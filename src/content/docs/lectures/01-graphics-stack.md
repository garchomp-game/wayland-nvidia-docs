---
title: "講義 01: Linux グラフィックススタックの全体像"
description: カーネルDRMからアプリケーションのGL呼び出しまで、Linuxでピクセルが画面に出るまでの層を一望する
---

「アプリで `glDrawArrays` を呼んだら、なぜ画面に三角形が出るのか」。
この一見単純な問いに答えるには、Linux のグラフィックススタックを下から順に
理解する必要があります。Wayland × NVIDIA の問題はすべてこの階層のどこかに
原因が宿っているので、まずここを押さえます。

## レイヤー全景

```
┌──────────────────────────────────────────────────────────┐
│ アプリケーション (Chrome, Blender, Firefox, ゲーム, ...) │
│   - libGL.so / libEGL.so / libvulkan.so を呼ぶ           │
└──────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────┐
│ GLVND (libGLdispatch, libGL.so, libEGL.so, libvulkan.so) │
│   - ベンダ非依存ディスパッチャ                            │
│   - 環境変数で実装ベンダを選ぶ                            │
└──────────────────────────────────────────────────────────┘
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
┌────────────────────────┐  ┌────────────────────────┐
│ Mesa                   │  │ NVIDIA proprietary     │
│  - libGL_mesa, iris    │  │  - libGLX_nvidia       │
│  - radeonsi, etc.      │  │  - libnvidia-glcore    │
│  - libvulkan_intel.so  │  │  - libnvidia-glsi      │
└────────────────────────┘  └────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────┐
│ libdrm / libgbm / EGL platform                           │
│   - DRM ioctl ラッパー                                   │
│   - GBM: バッファ確保                                    │
│   - EGL: ネイティブウィンドウへの接続                    │
└──────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────┐
│ Display server (Xorg / Wayland compositor)               │
│   - DRM master を保持                                    │
│   - 画面出力 (scanout) を制御                            │
└──────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────┐
│ Linux kernel                                             │
│   - DRM (Direct Rendering Manager) サブシステム          │
│   - KMS (Kernel Mode Setting)                            │
│   - dma-buf (バッファ共有)                               │
│   - 個別ドライバ: i915, amdgpu, nvidia.ko, radeon, ...   │
└──────────────────────────────────────────────────────────┘
                       │
                       ▼
                  GPU ハードウェア
```

## 各層の役割

### カーネル: DRM / KMS / dma-buf

Linux カーネル内で **GPU を抽象化する API** が DRM (Direct Rendering Manager)
です。GPU ベンダごとに `i915` (Intel), `amdgpu` (AMD), `nvidia` (NVIDIA out-of-tree)
といった個別ドライバが DRM のインターフェースに従って実装されています。

ユーザー空間からは `/dev/dri/card<N>` と `/dev/dri/renderD<N>` の二種類の
キャラクタデバイスとして見えます。

```
$ ls -la /dev/dri/
crw-rw----+ 1 root video  226,  1  card1
crw-rw----+ 1 root video  226,  2  card2
crw-rw----+ 1 root render 226,128  renderD128
crw-rw----+ 1 root render 226,129  renderD129
```

- **card** デバイス: モードセッティング（解像度変更や VBlank 待ち）を伴う
  完全機能。一度に一つのプロセスのみが「DRM master」になれる
- **renderD** デバイス: レンダリングのみ可能、モードセッティング不可。
  複数プロセスが同時に開ける

`boot_vga=1` の GPU はファームウェアが起動時に表示させたカードで、
通常はそのまま compositor の primary にもなります。

```
$ cat /sys/class/drm/card1/device/boot_vga
1
$ cat /sys/class/drm/card2/device/boot_vga
0
```

**KMS (Kernel Mode Setting)** は DRM のサブセットで、display 出力の構成
（解像度、リフレッシュレート、CRTC、connector、plane）を扱います。
昔はXサーバーがユーザー空間からモードセットしていたが、現在はカーネルが
担当することで早期ブート時のスプラッシュ表示や TTY も含めて統一管理できる
ようになりました。

**dma-buf** はカーネル内のバッファを **ファイルディスクリプタとして**
プロセス間 / ドライバ間で共有する仕組み。GPU が確保したバッファを
compositor に渡したり、別の GPU にインポートしたりするのに使います。
Wayland のゼロコピー描画はこれが土台です。

### libdrm / libgbm / EGL

カーネルの DRM API は ioctl でしか叩けないので、ユーザー空間用に
**libdrm** が薄いラッパーを提供しています。`drmModeAddFB2`、
`drmIoctl`、`DRM_IOCTL_PRIME_FD_TO_HANDLE` などはここの関数。

**libgbm (Generic Buffer Management)** は、libdrm の上に立つ「バッファを
確保する抽象 API」。`gbm_bo_create_with_modifiers()` で適切な tiling/
compression を持つバッファを取得し、それを EGL 経由でレンダリングターゲットに
できます。Wayland compositor は基本的に libgbm を使います。

**EGL** は OpenGL/GLES とネイティブウィンドウ系 (Wayland surface, X11
window, GBM device) を結ぶブリッジ。`eglGetPlatformDisplay(EGL_PLATFORM_GBM, ...)`
で GBM デバイス上の EGL display を作って、そこに GL コンテキストを
作るのが現代的なやり方。

### ベンダードライバ: Mesa vs NVIDIA proprietary

ハードウェアを実際に叩く部分の実装は二系統あります：

- **Mesa**: オープンソースの GL/Vulkan 実装。`iris` (Intel)、
  `radeonsi` (AMD)、`zink` (Vulkan-on-anything)、`nouveau` (NVIDIA reverse-engineered)
  など多数のドライバを内包。Wayland と非常に相性が良い設計。
- **NVIDIA proprietary**: NVIDIA 自身がリリースしているクローズドソース
  ドライバ。`libGLX_nvidia.so`、`libEGL_nvidia.so`、`libnvidia-glcore.so`、
  `libcuda.so` などのユーザー空間ライブラリ群と、`nvidia.ko`、
  `nvidia-modeset.ko`、`nvidia-drm.ko` のカーネルモジュール群で構成。

両方を一つのシステムに同居させ、アプリ単位でどちらを使うかを選ぶ仕組みが
**GLVND** (次章 [02 X11 vs Wayland](/lectures/02-x11-vs-wayland/) と
[05 GLVND](/lectures/05-glvnd/) で詳解)。

### Display server: Xorg / Wayland compositor

「ウィンドウを画面に並べる責任者」がディスプレイサーバ。

- **Xorg (X11)**: 1980 年代設計の、独立した中央サーバー。クライアントが
  X プロトコル経由で描画要求を送る。GLX 拡張で OpenGL 呼び出しを
  運ぶ。DRI3/Present 拡張で直接レンダリング (アプリが直接バッファを
  確保し、X server は composition だけ)。
- **Wayland compositor**: Xorg のような中央サーバーは存在せず、
  **compositor 自身が display server**。クライアント (アプリ) は
  Wayland プロトコルで接続し、wl_surface に dma-buf でバッファを
  attach して compositor に commit する。

KDE の **KWin Wayland** はこの compositor 役を担っています。詳しくは
[07 Compositor 内部](/lectures/07-compositor-internals/)。

### アプリケーション

アプリは libGL.so や libEGL.so、libvulkan.so を呼ぶだけで、内部で
GLVND がベンダーディスパッチャを介して実装ライブラリにつなげる。
モダンなブラウザ (Chrome) は ANGLE という抽象層を挟んで、内部 GLES API
を OS ネイティブの GL/Vulkan/Metal/D3D に変換しています。

## 「なぜWaylandでNVIDIAは難しいのか」の前哨

ここまでで層を一望しました。次章以降で詳しく見ていきますが、
Wayland × NVIDIA の困難の本質をひと言でまとめると、

> **dma-buf を介したコンポジタとアプリ間のバッファ共有が、Mesa 同士なら
> 滑らかに動くのに対し、NVIDIA proprietary の EGL は dma-buf import の
> ある種の format/modifier 組み合わせで失敗する**

ということです。X11 時代は X server が唯一の DRM master を持ち、
ベンダー独自の path で composition していたのでこの問題が表面化
しなかった。Wayland では各アプリが直接 dma-buf を扱うため、ベンダー間の
相互運用性の差がそのまま動作不能になります。

詳しくは [02 X11 vs Wayland](/lectures/02-x11-vs-wayland/) と
[06 EGL/GBM/dma-buf](/lectures/06-egl-gbm-dmabuf/) で。

---

**次章**: [02 X11 と Wayland の根本的な違い](/lectures/02-x11-vs-wayland/)
