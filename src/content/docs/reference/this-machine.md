---
title: このマシンの諸元
description: 本サイトのケーススタディ環境 (Dell G3 15 3500 / Kubuntu 26.04) のスペックと現状値
---

本サイトの記述は、すべてこのマシンで実機検証されています。
読者の環境との差を見るリファレンスとして残します。

## ハードウェア

### 機種

- **メーカー**: Dell
- **モデル**: G3 15 3500
- **形態**: ゲーミングノート (15 インチ、MUXless Optimus)
- **ホスト名**: garchompgame-g33500

### CPU

- Intel Core i7 (Comet Lake-H 世代)
- 内蔵グラフィックス: Intel UHD Graphics CML GT2 (`0x8086:0x9bc4`)

### dGPU

- NVIDIA GeForce GTX 1660 Ti Mobile (Turing TU116M)
- VRAM: 6 GB GDDR6
- TDP: 80 W
- PCI ID: `0x10de:0x2191`
- Compute Capability: 7.5
- RT cores / Tensor cores: なし (1660 Ti なので)

### ディスプレイ

- 内蔵 eDP: 1920×1080 / 144 Hz / 8-bit / sRGB
- 物理配線: iGPU 直結 (MUXless)
- DRM connector 名: `card1-eDP-1` (iGPU 側)

## OS / カーネル

| 項目 | 値 |
| --- | --- |
| OS | Ubuntu 26.04 LTS "Resolute Raccoon" |
| Flavor | Kubuntu 26.04 |
| Kernel | 7.0.0-14-generic (PREEMPT_DYNAMIC) |
| アーキテクチャ | x86_64 |
| Init | systemd |
| Shell | bash |

### `/proc/cmdline`

```
BOOT_IMAGE=/boot/vmlinuz-7.0.0-14-generic root=UUID=80b9c7d5-50a5-4cc2-8542-372816359908 ro quiet splash
```

NVIDIA 関連の cmdline パラメータは無し (modprobe.d で設定)。

### GRUB

```
GRUB_CMDLINE_LINUX_DEFAULT='quiet splash'
GRUB_CMDLINE_LINUX=""
/etc/default/grub.d/ : 空
```

## デスクトップ

| 項目 | 値 |
| --- | --- |
| Display server | Wayland |
| Compositor | KWin Wayland 6.6.4 |
| DE | KDE Plasma 6.6.4 |
| Display Manager | SDDM |
| Theme | Kubuntu (default) |

### SDDM 設定

```ini
# /etc/sddm.conf.d/10-wayland.conf
[General]
DisplayServer=wayland
GreeterEnvironment=QT_WAYLAND_SHELL_INTEGRATION=layer-shell
[Wayland]
CompositorCommand=kwin_wayland --drm --no-lockscreen --no-global-shortcuts --locale1
```

## NVIDIA driver

| 項目 | 値 |
| --- | --- |
| パッケージ | nvidia-driver-580 (proprietary, closed kernel modules) |
| バージョン | 580.142-0ubuntu3 |
| DKMS | nvidia-dkms-580 |
| CUDA Version | 13.0 (driver 同梱、toolkit 別途) |

### カーネルモジュール

```
nvidia_uvm     2109440
nvidia_drm      143360
nvidia_modeset 1634304
nvidia       104099840
```

すべて load 済み。

### modprobe.d 設定

`/etc/modprobe.d/nvidia-graphics-drivers-kms.conf`:
```
options nvidia_drm modeset=1
options nvidia NVreg_PreserveVideoMemoryAllocations=1
options nvidia NVreg_TemporaryFilePath=/var
```

`/lib/modprobe.d/nvidia-kms.conf` (nvidia-prime 提供):
```
options nvidia-drm modeset=1
```

`/lib/modprobe.d/nvidia-graphics-drivers.conf`:
```
blacklist nouveau
blacklist nova
alias nouveau off
```

## Mesa

```
$ glxinfo -B | grep "OpenGL version"
OpenGL version string: 4.6 (Compatibility Profile) Mesa 26.0.3-1ubuntu1
```

## DRM デバイス

```
/dev/dri/by-path/
  pci-0000:00:02.0-card    -> card1 (iGPU)
  pci-0000:00:02.0-render  -> renderD128 (iGPU)
  pci-0000:01:00.0-card    -> card2 (dGPU)
  pci-0000:01:00.0-render  -> renderD129 (dGPU)

card1: vendor=0x8086 device=0x9bc4 driver=i915     boot_vga=1
card2: vendor=0x10de device=0x2191 driver=nvidia   boot_vga=0
```

## udev rules (関連抜粋)

```
/lib/udev/rules.d/30-discrete-gpu.rules:
  DRIVERS=="nvidia", SUBSYSTEM=="drm", TAG+="switcheroo-discrete-gpu"

/lib/udev/rules.d/71-nvidia.rules:
  master-of-seat tagging, runtime PM, modprobe loaders

/lib/udev/rules.d/71-u-d-c-gpu-detection.rules:
  ubuntu-drivers-common: SimpleDRM 除去
```

KWin/SDDM 向けの GPU 優先度ルールは存在しない (これは Kubuntu 26.04 の
仕様)。

## prime-select

```
$ prime-select query
nvidia
$ cat /etc/prime-discrete
on
```

ただし Wayland セッションで使用しているため、`prime-select nvidia` の
効果は限定的 (詳細は [prime-select の正体](/practical/prime-select/))。

## アイドル状態の数値

```
$ nvidia-smi --query-gpu=power.draw,utilization.gpu,pstate,memory.used --format=csv
power.draw, utilization.gpu, pstate, memory.used
2.10 W, 0 %, P8, 1 MiB
```

GTX 1660 Ti の最低消費電力 (P8) で 2W 程度。実用上は十分省電力。

## 動作中 (Chrome dGPU 化後)

```
$ nvidia-smi
+-----------------------------------------------------------------------------------------+
| GPU 0: NVIDIA GeForce GTX 1660 Ti  Off | 00000000:01:00.0 Off |                  N/A    |
| N/A   36C   P8    2W /   80W           |   83MiB / 6144MiB    |  2%    Default          |
+-----------------------------------------------------------------------------------------+
| Processes:                                                                              |
|     12822  G  ...e-platform=x11 --use-angle=gl                          1MiB             |
|     12866  G  ...rack-uuid=3190708988185955192                         76MiB             |
|     13064  G  ...asma-browser-integration-host                          1MiB             |
+-----------------------------------------------------------------------------------------+
```

Chrome の各サブプロセスが Type=G (Graphics) として登録、合計 78 MiB の
VRAM 使用。

webglsamples aquarium 2000 fish 負荷時:

```
power.draw: 21.6 W
utilization.gpu: 42 %
pstate: P0
```

## ユーザー空間の構成

```
~/scripts/
  chrome-dgpu       — Chrome dGPU wrapper
  gpu_probe.sh      — power-draw based detection
  recovery.sh.example

~/configs/          (git 管理)
  CLAUDE.md         — 知識ベース
  dgpu-apps.md      — アプリ別ステータス
  .bak/             — system .desktop のバックアップ

~/.local/share/applications/
  google-chrome.desktop          (override)
  com.google.Chrome.desktop      (override)
```

## このマシンの制約

- **MUXless**: KWin を dGPU 上で動かすことは原理的に不可能
- **NVIDIA proprietary EGL の dma-buf interop**: Wayland ozone Chrome は
  動かない (Xwayland 経路で運用)
- **Dell の SBIOS が NVPCF 未実装**: nvidia-powerd が起動できないが実害なし

## 比較対象としての他環境

| 環境 | KWin が dGPU で動くか | per-app offload | 推奨ozone |
| --- | --- | --- | --- |
| 本マシン (G3 15 3500) | No | Yes | x11 |
| MUX 付き Lenovo Legion | Yes (BIOS Discrete モード) | Yes | x11 推奨だが wayland も検討余地 |
| Steam Deck (AMD APU) | n/a (dGPU なし) | n/a | wayland |
| AMD dGPU 構成 | Yes | n/a (Mesa 完全対応) | wayland |

NVIDIA + Wayland の本質的な制約はハードウェア構成と driver の dma-buf
interop で決まります。

---

**前**: [カーネルパラメータ](/reference/kernel-params/) /
**次**: [ケーススタディ](/case-study/journey/)
