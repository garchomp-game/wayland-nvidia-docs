---
title: "講義 04: NVIDIA ドライバの構造"
description: nvidia.ko / nvidia-modeset.ko / nvidia-drm.ko / userspace ライブラリ群とパッケージ構成、open kernel modules との違い
---

NVIDIA proprietary driver は単一の塊ではなく、カーネルモジュール群と
ユーザー空間ライブラリ群が連携した複雑な構造をしています。これを把握すると、
dmesg や `/proc/<pid>/maps` のログを正しく読めるようになります。

## カーネルモジュール

NVIDIA 580 系のドライバは以下の 4 つのカーネルモジュールから構成されます。

| モジュール | 役割 |
| --- | --- |
| `nvidia.ko` | コア。GPU のレジスタ操作、メモリ管理、コンテキストスイッチ |
| `nvidia-modeset.ko` | KMS (Kernel Mode Setting) 機能。display 出力の構成 |
| `nvidia-drm.ko` | Linux DRM サブシステムへのブリッジ。`/dev/dri/cardN` を作る |
| `nvidia-uvm.ko` | Unified Virtual Memory。CUDA の統一仮想アドレス空間 |

ロード状態の確認:

```sh
$ lsmod | grep nvidia
nvidia_uvm           2109440  2
nvidia_drm            143360  1
nvidia_modeset       1634304  1 nvidia_drm
nvidia              104099840  8 nvidia_uvm,nvidia_drm,nvidia_modeset
```

依存関係:

```
nvidia_uvm   → nvidia
nvidia_drm   → nvidia_modeset → nvidia
```

### nvidia-drm.ko の `modeset=1` パラメータ

最重要パラメータがこれ。Wayland で NVIDIA を使うには **必ず** `modeset=1` で
ロードされている必要があります。

```sh
# 設定ファイル (nvidia-driver-580 パッケージが配置)
$ cat /etc/modprobe.d/nvidia-graphics-drivers-kms.conf
options nvidia_drm modeset=1
options nvidia NVreg_PreserveVideoMemoryAllocations=1
options nvidia NVreg_TemporaryFilePath=/var

# 値の確認 (root で)
$ sudo cat /sys/module/nvidia_drm/parameters/modeset
Y
```

カーネルコマンドラインの `nvidia-drm.modeset=1` でも同じ効果ですが、
modprobe.d で設定されていれば必須ではありません。

`modeset=0` だと:

- nvidia-drm モジュールはロードされるが KMS を提供しない
- `/dev/dri/cardN` が NVIDIA に対して作られない
- Wayland compositor が NVIDIA を DRM device として開けない
- 結果: 何も Wayland で動かない

### nvidia-drm.ko の `fbdev=1` パラメータ (新)

NVIDIA 545 以降に追加された。 nvidia-drm が早期ブート時に framebuffer
console (`/dev/fb0`) を提供するようになる。Plymouth スプラッシュや
ログイン前 TTY を NVIDIA で表示できる。

MUXless ノートでは効果なし (panel が iGPU 直結のため)。

```sh
$ sudo cat /sys/module/nvidia_drm/parameters/fbdev
N
```

## ユーザー空間ライブラリ

```
/usr/lib/x86_64-linux-gnu/
├── libGLX_nvidia.so.580.142     ← GLX vendor library (X11/Xwayland用GL)
├── libEGL_nvidia.so.580.142     ← EGL vendor library
├── libGLESv2_nvidia.so.580.142  ← OpenGL ES 2/3 用
├── libGLESv1_CM_nvidia.so.580.142 ← OpenGL ES 1.1 (compat)
├── libnvidia-glcore.so.580.142  ← GL コア実装本体
├── libnvidia-glsi.so.580.142    ← GL System Interface
├── libnvidia-gpucomp.so.580.142 ← GPU コンパイラ (シェーダコンパイル)
├── libnvidia-tls.so.580.142     ← Thread Local Storage helper
├── libnvidia-allocator.so.580.142 ← bufferアロケータ (GBM代替)
├── libnvidia-eglcore.so.580.142 ← EGL コア
├── libnvidia-rtcore.so.580.142  ← Ray Tracing
├── libnvidia-vulkan-producer.so.580.142
├── libcuda.so.580.142           ← CUDA runtime
├── libnvcuvid.so.580.142        ← NVDEC (video decode)
├── libnvidia-encode.so.580.142  ← NVENC (video encode)
├── libnvidia-fbc.so.580.142     ← Frame Buffer Capture
└── ...
```

### GL の経路

アプリが OpenGL を呼ぶときの実際のロード順 (NVIDIA path):

```
app
  ↓ dlopen("libGL.so.1")
libGL.so.1 (GLVND ベンダ非依存)
  ↓ libGLdispatch.so がベンダ選択
  ↓ __GLX_VENDOR_LIBRARY_NAME=nvidia なので
  ↓ dlopen("libGLX_nvidia.so")
libGLX_nvidia.so
  ↓ 内部で
  ↓ libnvidia-glcore.so (実装本体)
  ↓ libnvidia-glsi.so   (X接続を扱う)
  ↓ libnvidia-tls.so    (TLS helper)
  ↓ ioctl() to /dev/nvidia*
[nvidia.ko in kernel]
  ↓ PCI MMIO
[GPU hardware]
```

`/proc/<chrome-gpu-pid>/maps` で実際にどれがロードされているか覗くと:

```
/usr/lib/x86_64-linux-gnu/libGLdispatch.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGL.so.1.7.0
/usr/lib/x86_64-linux-gnu/libGLX.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGLX_nvidia.so.580.142    ← ★これが居ればOK
/usr/lib/x86_64-linux-gnu/libnvidia-glcore.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-glsi.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-tls.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-allocator.so.580.142
```

## カーネルデバイスノード

NVIDIA ドライバは `/dev/nvidia*` 系の専用ノードを作ります。

```sh
$ ls -la /dev/nvidia*
crw-rw-rw- 1 root root 195,   0 Apr 26 18:02 /dev/nvidia0
crw-rw-rw- 1 root root 195, 255 Apr 26 18:02 /dev/nvidiactl
crw-rw-rw- 1 root root 195, 254 Apr 26 18:02 /dev/nvidia-modeset
crw-rw-rw- 1 root root 235,   0 Apr 26 18:02 /dev/nvidia-uvm
crw-rw-rw- 1 root root 235,   1 Apr 26 18:02 /dev/nvidia-uvm-tools
```

- `/dev/nvidia0`: GPU 本体 (複数 GPU なら 0, 1, 2…)
- `/dev/nvidiactl`: 制御チャンネル
- `/dev/nvidia-modeset`: KMS 機能
- `/dev/nvidia-uvm`, `/dev/nvidia-uvm-tools`: CUDA UVM
- `/dev/dri/card<N>` `/dev/dri/renderD<N>`: 通常の DRM インターフェース
  (nvidia-drm.ko が提供)

## nvidia-driver-580 vs nvidia-driver-580-open

NVIDIA は 515 以降、**カーネルモジュール部分だけ open source 化** しました。
これは GPU ファームウェアの高機能化 (GSP - GPU System Processor) によって、
ホスト側のカーネルモジュールが薄くなり、open source にできたためです。

### closed kernel modules (`nvidia-driver-580`)

- 従来からの「proprietary」と呼ばれていたバージョン
- nvidia.ko など全カーネルモジュールがバイナリブロブ
- DKMS で kernel リビルド毎に再ビルド
- 全 GPU 世代対応 (Maxwell, Pascal, Turing, Ampere, Ada, Hopper, Blackwell)

### open kernel modules (`nvidia-driver-580-open`)

- カーネルモジュール部分が open source (MIT/GPL dual license)
- ユーザー空間ライブラリ (libGLX_nvidia など) は **依然 proprietary**
- **Turing 以降 (GTX 16xx, RTX 20xx 以降) のみサポート**
- DKMS でビルドする点は同じ
- GBM/Wayland 周りが先行して改善されることが多い

ハードウェアが Turing 以降であれば、open kernel modules を試す価値があります
(GTX 1660 Ti は Turing なので対象)。本サイトの環境では closed を採用していますが、
将来的な移行対象として記録しておきます。

切り替え (将来やる場合の参考):

```sh
# 事前に必ずバックアップとリカバリ手段を用意してから
sudo apt install nvidia-driver-580-open
# DKMS が衝突するため自動的に nvidia-driver-580 が外される
sudo update-initramfs -u -k all
sudo reboot
```

## firmware

`/lib/firmware/nvidia/580.142/` 以下に、GPU System Processor (GSP) 用の
firmware が配置されています。Turing 以降では GSP の実装が改善され、
特に Linux 上での電源管理が安定してきています。

```sh
$ dpkg -l | grep nvidia.*firmware
ii  linux-firmware-nvidia-graphics       20260319.git217ca6e4-0ubuntu1
ii  nvidia-firmware-580-580.142          580.142-0ubuntu3
```

## 関連 systemd サービス

NVIDIA driver パッケージに含まれる、知っておくべきサービス。

| サービス | 役割 |
| --- | --- |
| `nvidia-persistenced.service` | persistence mode (UVM コンテキストを保持) |
| `nvidia-powerd.service` | NVPCF (Power Control Framework) 経由の電源管理 |
| `nvidia-suspend.service` | サスペンド時の VRAM 退避 |
| `nvidia-resume.service` | resume 時の VRAM 復元 |
| `nvidia-hibernate.service` | hibernate 時の VRAM 退避 |

`NVreg_PreserveVideoMemoryAllocations=1` (modprobe.d で設定) と組み合わせて、
suspend/resume での VRAM 内容保全を担います。これが無いと sleep 復帰後に
画面が壊れることがあります。

## まとめ

- カーネル側は `nvidia.ko` (コア) + `nvidia-modeset.ko` (KMS) +
  `nvidia-drm.ko` (DRM bridge) + `nvidia-uvm.ko` (CUDA) の 4 モジュール構成
- Wayland で動かすには `nvidia-drm modeset=1` が必須
- ユーザー空間は GLVND 経由で `libGLX_nvidia.so` などのベンダーライブラリを
  ロード。`/proc/<pid>/maps` でロード状態を直接確認できる
- Turing 以降のハードウェアでは open kernel modules も選択肢

---

**前章**: [03 Optimus と PRIME](/lectures/03-optimus/) /
**次章**: [05 GLVND - vendor-neutral GL dispatch](/lectures/05-glvnd/)
