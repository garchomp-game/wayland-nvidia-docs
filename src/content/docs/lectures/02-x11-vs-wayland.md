---
title: "講義 02: X11 と Wayland の根本的な違い"
description: クライアント-サーバ分離 / DRM master の所有 / バッファフローの観点から、X11 と Wayland のアーキテクチャ差を理解する
---

「X11 では `prime-select nvidia` が効いたのに Wayland で効かない」のような
現象は、実装上のバグではなく**アーキテクチャ的に必然**です。
両者の設計思想の違いを押さえれば、自然に納得できます。

## 役者の対比表

| 項目 | X11 (Xorg) | Wayland |
| --- | --- | --- |
| 中央サーバ | Xorg バイナリ (`/usr/bin/Xorg`) が独立プロセス | compositor 自身が display server |
| 通信プロトコル | X protocol (TCP/UNIXソケット) | Wayland protocol (UNIXソケット) |
| GPU の所有 | Xorg が DRM master | compositor が DRM master |
| OpenGL の経路 | GLX 拡張 (X protocol 上) または DRI3 で直接レンダ | EGL on Wayland (`EGL_PLATFORM_WAYLAND`) または Xwayland (X11互換) |
| バッファ共有 | DRI3 + Present (XID-based) | wl_buffer (dma-buf or shm) |
| 設定ファイル | `/etc/X11/xorg.conf` で server 全体を構成 | コンポジタ固有の設定 (KWinなら kwinrc 等) |
| アプリの GPU 選択 | Xorg の Device セクション、または DRI_PRIME | compositor 選択 + 環境変数 (`KWIN_DRM_DEVICES` 等) |

## X11 のアーキテクチャ

```
┌─────────────────────────────────────────┐
│ Xorg (privileged or root-equivalent)    │
│  - DRM master を保持                    │
│  - すべての画面出力を統括               │
│  - GLX を介して GL 呼び出しを伝送       │
└─────────────────────────────────────────┘
        ▲              ▲              ▲
        │ X protocol   │              │
        │              │              │
┌───────┴──────┐ ┌─────┴──────┐ ┌─────┴──────┐
│ Window mgr   │ │ Chrome     │ │ Terminal   │
│ (KWin X11)   │ │            │ │            │
└──────────────┘ └────────────┘ └────────────┘
```

ポイントは、**Xorg ただ一つが DRM master**で、すべての出力を統括する
構造であること。`prime-select nvidia` を実行すると、

1. `/etc/X11/xorg.conf` (あるいは `xorg.conf.d/` 内) に NVIDIA-only の
   Device/Screen セクションを書く
2. Xorg を再起動すると、書かれた設定どおりに NVIDIA を唯一のスクリーンとして
   ロード
3. iGPU は使われず、すべてが NVIDIA バイナリドライバ経由で出力される

…という流れが動いていました。MUXless ノートでも、X.org が iGPU の framebuffer
を別途確保し、NVIDIA 上の出力を **reverse PRIME** で iGPU の framebuffer に
コピーすることで「すべて dGPU」のように見せていた。

## Wayland のアーキテクチャ

```
┌──────────────────────────────────────────┐
│ Compositor (KWin Wayland, mutter, sway)  │
│  - DRM master を保持                     │
│  - 画面出力                              │
│  - クライアントから dma-buf を受け取り合成 │
└──────────────────────────────────────────┘
   ▲            ▲              ▲
   │ wayland    │              │
   │ protocol   │              │
┌──┴────────┐ ┌─┴──────┐ ┌─────┴──────┐
│ konsole   │ │ Chrome │ │ Xwayland   │
│           │ │        │ │ (X11互換) │
└───────────┘ └────────┘ └────────────┘
                              ▲
                              │ X protocol
                  ┌───────────┴────────────┐
                  │ X11 native apps        │
                  │ (GIMP X11, ゲーム etc) │
                  └────────────────────────┘
```

ここでの大きな違いは：

1. **DRM master は compositor が単独で持つ**。アプリは DRM master に
   触れない。
2. **アプリは EGL on Wayland か Xwayland のどちらかでレンダリング**。
   EGL on Wayland では、アプリが GBM デバイスを開いてバッファを確保し、
   そのバッファを wl_buffer (dma-buf 形式) として compositor に渡す。
3. **compositor は受け取った dma-buf を import して composition する**。
   ここで NVIDIA proprietary EGL が他ベンダーの dma-buf を
   import できないと破綻する。
4. **Xorg のような中央 config はない**。compositor 自身がどう DRM
   デバイスを選ぶかは compositor の実装次第。

## DRM master の話

DRM master は「画面出力を支配する権限」と思っていい。一度に一つのプロセスのみ。

- X11: Xorg が DRM master
- Wayland: compositor が DRM master
- どちらでもない: TTY のみ

KWin Wayland 起動時は、compositor が `boot_vga=1` のカード（通常は iGPU）を
DRM master として開きます。これは KWin の起動コードに焼き込まれており、
強制的に dGPU を DRM master にしようとすると、

- そもそも dGPU に CRTC/connector が無い (MUXless) → 起動失敗 → 黒画面
- たとえ CRTC があっても、firmware が iGPU を boot device にしている限り、
  DRM master 切り替え時に同期問題

…が発生します。

## バッファフローの違い

### X11 における描画と表示

DRI3 を使う現代的な X11 クライアントの例:

1. アプリは EGL を使って自分でバッファを確保 (`gbm_bo_create`)
2. レンダリング結果を `Present` 拡張経由で X server に通知
3. X server (= Xorg) が compositor (=KWin X11) と協調して画面に出す

NVIDIA proprietary では、ここで EGL が Mesa (i915) ではなく
NVIDIA 独自の path を取る。アプリは `libGLX_nvidia.so` 経由で X server に
GLX 命令を送り、X server 側でも nvidia-glx モジュールが処理する、という
ベンダ専用ループで完結できる。これが X11 で NVIDIA が「動く」感覚を
作っていた原因。

### Wayland における描画と表示

```
[ アプリ ]
  ↓ gbm_bo_create() で /dev/dri/renderD128 (iGPU) または
  ↓ /dev/dri/renderD129 (dGPU) にバッファ確保
  ↓ EGL でレンダリング
  ↓ wl_surface.attach (dma-buf として渡す) + commit
[ Wayland compositor (KWin) ]
  ↓ wl_buffer を dma-buf としてカーネルから受け取る
  ↓ EGL で import (eglCreateImageKHR with EGL_LINUX_DMA_BUF_EXT)
  ↓ compositor のシーンに合成
  ↓ atomic KMS で scanout
[ 物理ディスプレイ ]
```

決定的なのは **「アプリと compositor は別プロセスで、別 DRM デバイスを
開いている可能性がある」** こと。Optimus 環境では：

- アプリ (Chrome の GPU process) → dGPU (renderD129) でレンダリング
- compositor (KWin) → iGPU (renderD128) で scanout

この経路では、dGPU 上で確保された dma-buf を **iGPU の EGL が import** する
必要があります。Mesa (iGPU) は同じく Mesa の dGPU バッファなら問題なく
import できる (format/modifier の標準セットを共有しているので)、しかし
**NVIDIA EGL が確保したバッファを Mesa にimport** や、その逆は、
modifier negotiation がうまく行かないケースが多々あります。

これが「Chrome on Wayland で NVIDIA を ozone backend に使うと、
`eglCreateImage 0x3004 (EGL_BAD_PARAMETER)` で GPU process が落ちる」現象の
直接原因です。本サイトのケーススタディで実際に踏みました
([troubleshooting/dma-buf-failure](/troubleshooting/dma-buf-failure/))。

## Xwayland — 互換レイヤ

X11 ネイティブアプリを Wayland 上で動かすために、Xorg をクライアント化した
**Xwayland** が動いています。

```
┌─────────────────────────┐
│ KWin Wayland (compositor) │
└─────────────────────────┘
       ▲ wayland protocol
       │
┌──────┴───────────┐
│ Xwayland (= Xorg in client mode)│
│  - X11 protocol を内部で受ける│
│  - Wayland surface に DRI3 でレンダリング結果を出す│
└──────────────────┘
       ▲ X protocol
       │
┌──────┴───────────┐
│ X11 native アプリ (GIMP, Steam 等) │
└──────────────────┘
```

Xwayland はアプリにとっては従来の X server と区別がつかないので、
**X11 で動いていた NVIDIA 経路がそのまま使える**。Mesa の Xwayland 内部で
buffer を確保し、Xwayland が Mesa の format で wl_buffer として
KWin に渡す。compositor から見れば「Mesa が確保したバッファ」なので
import に失敗しない。

これが「Chrome は `--ozone-platform=x11` で動かすと安定する」理由で、
Optimus + NVIDIA proprietary 環境でほぼ唯一の現実的な逃げ道です。
詳しくは [troubleshooting/dma-buf-failure](/troubleshooting/dma-buf-failure/)。

## まとめ

- X11 ではディスプレイサーバ (Xorg) が **唯一の DRM master** だったため、
  ベンダ独自の path で完結していた
- Wayland ではアプリ自身が GPU バッファを確保し、compositor に渡すため、
  **ベンダ間相互運用性 (dma-buf interop) がそのまま実用性を左右する**
- Mesa は同じプロジェクト内で format/modifier を統一しているので問題なし
- NVIDIA proprietary は EGL の dma-buf import で破綻しやすいので、
  Optimus 環境では **Xwayland 経由 (X11 ozone)** に逃がすのが現実解

---

**前章**: [01 Linux Graphics Stack](/lectures/01-graphics-stack/) /
**次章**: [03 Optimus と PRIME](/lectures/03-optimus/)
