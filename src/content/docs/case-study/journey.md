---
title: 「prime-select nvidia が効かない」から Chrome dGPU 化までの記録
description: Kubuntu 24.04 X11 から 26.04 Wayland にアップグレード後、dGPU が活用できなくなった現象を追って解決した実録
---

このケーススタディは、本サイトの全コンテンツの起点になった実体験の
記録です。同じ症状で困っている読者が、どこから手を付ければよいかの
ガイドにもなるよう、時系列で書き残します。

## 0. 出発点

### 環境

[このマシンの諸元](/reference/this-machine/) 参照。要点:

- Dell G3 15 3500 (MUXless Optimus)
- Kubuntu 26.04 LTS にアップグレード直後
- NVIDIA proprietary driver 580.142

### 期待

24.04 LTS (X11) のとき、`prime-select nvidia` 状態にすればすべての画面が
NVIDIA dGPU で動いており、Chrome や Firefox、Steam ゲームが NVENC/CUDA を
普通に使えていた。26.04 にアップグレードしても同じはず。

### 実際の症状

`prime-select query` は `nvidia` を返し、`/etc/prime-discrete` も `on`。
ところが:

```sh
$ glxinfo -B
OpenGL renderer string: Mesa Intel(R) UHD Graphics (CML GT2)

$ nvidia-smi
| 0  NVIDIA GeForce GTX 1660 Ti  | 2W/80W | 1MiB/6144MiB |
| No running processes found    |
```

iGPU で動いている、dGPU はアイドル状態。何も dGPU を使っていない。

## 1. 慌てて壊した

ここで一度、`/etc/X11/xorg.conf` を直接編集して NVIDIA-only にしようと
して、再起動でログイン画面に到達できなくなり、結果として **再インストール
に至った**。

このときの教訓:

- `/etc/X11/xorg.conf` は Wayland セッションでは無視されると思いきや、
  Xwayland の起動に影響する。書き方を間違えるとログイン経路が壊れる
- TTY からのリカバリ手順を事前に整備していなかった
- 何が変わったか追跡できる仕組みがなかった (etckeeper 未導入)

これが本サイトの三原則 ([about](/intro/about/)) と、
[Safety Practices](/practical/safety/) の章を作った根本の動機。

## 2. 再インストール後、慎重に再開

再インストール後、改めて症状を観察:

- `prime-select nvidia` は実行済み
- `nvidia-settings` GUI で "NVIDIA (Performance Mode)" を選択済み
- 再起動 → やはり iGPU で動いている
- **二度と /etc/X11/ や /etc/modprobe.d/ は触らない** と決意

ここから AI コーディングアシスタント (Claude Code) を使って、
読み取り専用診断 → 仮説検証 → 安全な変更案の提示、というプロトコルで
進めることに。

## 3. Phase 1: 完全な現状把握

[診断チェックリスト](/practical/diagnosis/) のコマンド群を全部走らせて、
判明したこと:

### nvidia-drm.modeset は実は有効

カーネルコマンドラインに `nvidia-drm.modeset=1` は無いが、
`/etc/modprobe.d/nvidia-graphics-drivers-kms.conf` と
`/lib/modprobe.d/nvidia-kms.conf` の両方で `modeset=1` が設定されており、
dmesg で nvidia-drm の初期化が確認できた。

つまり「nvidia-drm.modeset=1 が無効になっている」という最初の仮説は外れ。

### 決定打: dGPU には CRTC が無い

dmesg を読み直して見つけた:

```
nvidia 0000:01:00.0: [drm] Cannot find any crtc or sizes
fbcon: i915drmfb (fb0) is primary device
```

これが MUXless ハードウェアの確定的な証拠。**dGPU に display connector が
存在しない**。eDP パネルは iGPU 直結。

### prime-select nvidia は X11 でしか効かない

Python ソースを追ったところ、`prime-select nvidia` は本来
`/etc/X11/xorg.conf` を生成して Xorg を NVIDIA-only にする仕組みだった。
Wayland セッションでは xorg.conf が読まれないので、効果が無い。

### KWin は boot_vga=1 を primary にしている

`qdbus6 org.kde.KWin /KWin supportInformation`:
```
OpenGL renderer string: Mesa Intel(R) UHD Graphics (CML GT2)
```

KWin 自体が iGPU で compositing している。`KWIN_DRM_DEVICES` で
NVIDIA を強制しても、CRTC が無いので起動失敗するだけ。

### Phase 1 の結論

「KWin Wayland 自体を dGPU で動かす」 という当初の期待は **MUXless
ハードウェアの制約により原理的に不可能**。実現可能なのは

> KWin Wayland はiGPUで動かしつつ、個別アプリのみ dGPU でレンダリング

という per-app offload 構成だけ。

## 4. Phase 2: per-app offload の方針確立

[Optimus と PRIME](/lectures/03-optimus/) を整理し、`prime-select on-demand`
が本来想定された運用形態であることを再確認。

実装方針:

1. `prime-select on-demand` に切り替え (将来)、または `nvidia` のままでも
   per-app offload は機能する (現状維持)
2. アプリ毎に wrapper script を作る
3. 環境変数 `__NV_PRIME_RENDER_OFFLOAD=1` 等で dGPU を起こす
4. system .desktop は触らず、`~/.local/share/applications/` で override

[per-app offload セットアップ](/practical/per-app-offload/) のテンプレが
ここで成立。

## 5. Phase 3: Chrome の dGPU 化試行

最初の wrapper:

```sh
#!/usr/bin/env bash
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/google-chrome-stable --use-angle=gl "$@"
```

検証:

```
$ ~/scripts/gpu_probe.sh -- ~/scripts/chrome-dgpu chrome://gpu
max_power: 19.64 W
max_util:  1 %
VERDICT: dGPU USED
```

power が上がっている。`/proc/<gpu-pid>/maps` で `libGLX_nvidia.so.580.142`
がロードされていることも確認。

> ここまでで「動いた!」と思ったが、ユーザーが Chrome を起動して
> chrome://gpu を見ると、すべて `Software only` になっていた。

## 6. つまずき: GPU process が連続クラッシュ

実際の chrome://gpu Output:

```
Graphics Feature Status
=======================
Canvas: Software only. Hardware acceleration disabled
Compositing: Software only. Hardware acceleration disabled
OpenGL: Disabled
[全部 Software only]

Driver Information
==================
GPU0: VENDOR= 0x10de, DEVICE=0x2191, *ACTIVE*    ← NVIDIA active
GPU process crash count: 3                       ← クラッシュ3回

Log Messages
============
'--ozone-platform=wayland' is not compatible with Vulkan.
eglCreateImage failed with 0x00003004
OzoneImageBacking::ProduceSkiaGanesh failed
Restarting GPU process due to unrecoverable error.
GpuProcessHost: The GPU process exited with code 8704.
[同じエラーが3回繰り返し]
```

ここで全機能 Software only に。NVIDIA が Active GPU として選ばれているが、
**dma-buf import で連続クラッシュしている** という状況。

## 7. 原因究明: dma-buf interop の壁

[EGL / GBM / dma-buf](/lectures/06-egl-gbm-dmabuf/) を学び直し、

- Chrome (NVIDIA EGL) が KWin (Mesa, iGPU 上) から渡される dma-buf を
  EGLImage として import しようとしている
- KWin の dma-buf は Mesa の I915 modifier を持つ
- NVIDIA EGL は I915 modifier を理解できないので
  `EGL_BAD_PARAMETER` (0x3004)
- 3 回クラッシュで Chrome が GPU を全停止

という鎖が判明。

これは特定のバグというよりも、**NVIDIA proprietary EGL と Mesa の
dma-buf modifier 互換性が不完全** というアーキテクチャ的な問題。

## 8. 解決: Xwayland に逃がす

`--ozone-platform=x11` で Chrome を Xwayland 経由にする方針:

- Chrome は X11 native アプリとして動作
- バッファ確保は **Xwayland (Mesa) が行う**
- compositor (KWin) には Mesa 確保のバッファだけが渡る
- modifier 互換性に問題なし

更新後の wrapper:

```sh
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/google-chrome-stable \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

検証:

```
$ ~/scripts/gpu_probe.sh -- ~/scripts/chrome-dgpu webglsamples.org/aquarium/
max_power: 21.61 W
max_util:  42 %
VERDICT: dGPU USED
```

```
$ /proc/<gpu-pid>/maps
libGLX_nvidia.so.580.142
libnvidia-glcore.so.580.142
libnvidia-allocator.so.580.142
[いずれもロード済み]
```

## 9. 確認: chrome://gpu の最終状態

ユーザーが Chrome を完全終了 → 新 wrapper で再起動 → chrome://gpu:

```
Graphics Feature Status
=======================
Canvas: Hardware accelerated
Compositing: Hardware accelerated
OpenGL: Enabled
Rasterization: Hardware accelerated
Video Decode: Hardware accelerated
WebGL: Hardware accelerated
WebGPU: Hardware accelerated

Driver Information
==================
GPU0: VENDOR= 0x10de, DEVICE=0x2191, DRIVER_VENDOR=NVIDIA, DRIVER_VERSION=580.142 *ACTIVE*
GL_VENDOR: Google Inc. (NVIDIA Corporation)
GL_RENDERER: ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2, OpenGL 4.5.0 NVIDIA 580.142)
Ozone platform: x11
GPU process crash count: 0
```

`crash count: 0`、すべて Hardware accelerated。`nvidia-smi` でも Chrome の
プロセスが Type=G で登録、VRAM 78 MiB 使用。

完成。

## 10. 学び

このケースを通じて確立した知識ベース:

### 確定事実

1. MUXless Optimus ノートでは KWin Wayland を dGPU で動かすことはできない
2. `prime-select nvidia` は X11 専用で Wayland では効果限定
3. NVIDIA proprietary EGL は Mesa の dma-buf modifier を import できない
4. Chrome は `--ozone-platform=x11` で Xwayland 経由にすれば安定する
5. per-app offload (環境変数 + wrapper) はアーキテクチャ的に正しいやり方

### 方法論

- **read-only 診断 (Phase 1) を必ず最初に行う** — 仮説で動くより観察を
  優先
- **数値で検証する** — 「動いてる気がする」を信じない
- **小さく変更して、ロールバック可能性を担保** — `~/scripts/` と
  `~/.local/share/applications/` で全部完結すれば、最悪削除で戻せる
- **Markdown で記録を残す** — 半年後の自分のために git でバージョン管理

### Claude Code との協業

このケースを通じて、AI コーディングアシスタントに以下のルールで
作業させることが有効と確認:

- システムレベル変更は人間承認必須
- すべての変更にバックアップコマンド付与
- TTY リカバリ手順を変更案と必ずペアで提示
- Phase 1 (診断) は自動、Phase 2 (検証) は半自動、Phase 3 (変更) は手動

これを `~/configs/CLAUDE.md` に明文化して、セッションを跨いでも
コンテキストを引き継げるようにしている。

## 11. 残された課題

完成といったが、まだ手付かずの領域:

- **Steam ゲーム**: Proton 経由の Vulkan ゲームを dGPU で動かす (起動オプション
  経由で可能)
- **Blender Cycles**: CUDA レンダ自体は動いているが、Eevee viewport の
  offload はまだ未検証
- **OBS NVENC**: 配信用エンコーダの本格設定
- **Discord / VS Code**: Electron 系の dGPU 化 (Chrome レシピを応用)
- **open kernel modules**: 580-open へ切り替えると挙動が変わるか

これらは引き続き [アプリ別ガイド](/apps/chrome/) で検証していく予定。

## 12. 結論

「Wayland で NVIDIA は動かない」は半分正解、半分不正解。

正確には:

> 「Wayland で NVIDIA dGPU を **全画面の primary として** 動かすのは、MUXless
> ノートでは原理的に不可能。ただし **アプリ単位の offload では正常に動く**。
> Chromium 系は `--ozone-platform=x11` (Xwayland) で運用すれば安定する」

これを知っていれば、対処法は機械的なテンプレ作業に落とせます。
本サイトはそのテンプレ集です。

---

このケーススタディが、同じ症状で困っている読者の助けになれば幸いです。

---

**前**: [このマシンの諸元](/reference/this-machine/) /
**ホーム**: [Wayland × NVIDIA 完全攻略](/)
