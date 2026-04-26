---
title: dma-buf import failure (eglCreateImage 0x3004)
description: NVIDIA EGL が Wayland compositor の dma-buf を解釈できないという、Wayland × NVIDIA 最頻出のクラッシュパターン
---

Wayland × NVIDIA proprietary 環境で、Chromium 系アプリが
`eglCreateImage failed with 0x00003004` を出して GPU process がクラッシュする
現象は、本サイトのケーススタディでも実際に遭遇しました。
原因と対処を整理します。

## 症状

`chrome://gpu` の Log Messages セクション:

```
[ERROR:ui/ozone/platform/wayland/gpu/wayland_surface_factory.cc:252]
  '--ozone-platform=wayland' is not compatible with Vulkan.
[ERROR:ui/gl/angle_platform_impl.cc:47]
  ImageEGL.cpp:112 (operator()): eglCreateImage failed with 0x00003004
[ERROR:ui/gl/scoped_egl_image.cc:23]
  Failed to create EGLImage: EGL_SUCCESS
[ERROR:ui/ozone/common/native_pixmap_egl_binding.cc:75]
  Unable to initialize binding from pixmap
[ERROR:gpu/command_buffer/service/shared_image/ozone_image_backing.cc:315]
  OzoneImageBacking::ProduceSkiaGanesh failed to create GL representation
[ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:259]
  SharedImageManager::ProduceSkia: ... incompatible backing: CompoundImageBacking
[ERROR:components/viz/service/gl/exit_code.cc:13]
  Restarting GPU process due to unrecoverable error. Context was lost.
GpuProcessHost: The GPU process exited with code 8704.
```

数秒以内に同じエラーが3回繰り返され、`Disabled Features: all` で固定。

## 原因

[講義 06 EGL / GBM / dma-buf](/lectures/06-egl-gbm-dmabuf/) の通り、
Wayland では:

1. compositor (KWin) が dma-buf として buffer を確保 (Mesa / iGPU 上で)
2. その fd と format/modifier をクライアント (Chrome) に告知
3. クライアントが `eglCreateImage(EGL_LINUX_DMA_BUF_EXT)` で import

KWin が iGPU 上で確保したバッファは Intel の format modifier
(`I915_FORMAT_MOD_4_TILED` 等) を持っています。**NVIDIA proprietary EGL は
Intel modifier を解釈できない** ため、import 時に `EGL_BAD_PARAMETER` (0x3004)
を返す。

```
[Mesa iGPU]      modifier: I915_FORMAT_MOD_4_TILED
   buffer ─────fd──────► [NVIDIA EGL]
                              ↑
                              eglCreateImage → 0x3004 (BAD_PARAMETER)
```

## 確実な回避策

### 1. Xwayland 経由に逃がす (`--ozone-platform=x11`)

最も確実。Chrome を Xwayland 上で動かすと、

- Chrome は X11 native アプリとして動く
- バッファ確保は **Xwayland (Mesa) が行う**
- KWin への dma-buf 受け渡しは Mesa が確保したバッファ
- compositor (Mesa) と Xwayland (Mesa) の interop は問題なし

```sh
google-chrome --ozone-platform=x11
```

これで dma-buf interop の問題は完全に消えます。本サイトの Chrome レシピが
これを採用しています ([Chrome](/apps/chrome/))。

### 2. SwiftShader (CPU) に逃がす

GPU を一切使わない。当然パフォーマンスは大幅に落ちる。

```sh
google-chrome --use-gl=swiftshader
```

これは緊急時 (どうしても画面を出したい) の手段。

### 3. Mesa の zink 経由 (実験的)

Mesa の `zink` ドライバは「Vulkan の上に OpenGL を実装する」変わり種。
NVIDIA Vulkan ICD を使って zink で GL を動かすと、modifier が Mesa の
ものになり Wayland compositor との互換性が改善するかも (要検証)。

```sh
MESA_LOADER_DRIVER_OVERRIDE=zink \
  __GLX_VENDOR_LIBRARY_NAME=mesa \
  google-chrome
```

これは現状実用ベースではなく、研究用途。

## 根本的な解決の進捗

### NVIDIA driver 側

NVIDIA は 555 系以降で Linux Wayland 対応を継続改善しています:

- 555 (2024-05): GBM API の堅牢化、explicit sync 対応
- 560 (2024-09): Wayland linux_dmabuf_v1 modifier の理解範囲拡大
- 570 (2025-): Mesa との interop 改善
- 580 (2026-) ※本サイト環境: 改善継続中だが Chromium 系での dma-buf 互換は
  未だ不安定

driver 600 系で大きく改善する可能性あり。

### Mesa 側

Mesa は zink + linux_dmabuf_v1 の協調を進めています。長期的には
**「Mesa zink + NVIDIA Vulkan ICD」** の組み合わせが、proprietary GL stack の
代替として成熟する可能性。

### Chromium 側

Chromium も Wayland ozone の堅牢化に投資しており、 issue
[crbug/1422587](https://crbug.com/1422587) や
[crbug/1429991](https://crbug.com/1429991) などで追跡中。

## debugging tips

問題が出ているのが本当に dma-buf import か確認したいとき:

### 1. WAYLAND_DEBUG で詳細ログ

```sh
WAYLAND_DEBUG=1 google-chrome --ozone-platform=wayland 2>&1 | grep -i dmabuf
```

`wl_buffer@... -> destroyed` のように short-lived な buffer が見えていれば
import 失敗の証拠。

### 2. KWin 側のログ

```sh
journalctl --user -b 0 -u plasma-kwin_wayland --no-pager | grep -i dmabuf
```

KWin が dmabuf に関するエラーを出していないか確認。

### 3. NVIDIA driver debug

```sh
__NV_PRIME_RENDER_OFFLOAD=1 \
  __GL_DEBUG=1 \
  google-chrome --ozone-platform=wayland 2>&1 | head -100
```

NVIDIA 内部の debug 出力。エラーが詳細に出ます。

## 関連する補助フラグ

NVIDIA proprietary が一部の dma-buf import を諦めて linear に fallback
できるよう、補助的に効くことがあるフラグ:

```sh
# KWin に linear modifier だけを使わせる (= NVIDIA でも import 可)
KWIN_DRM_USE_MODIFIERS=0   kwin_wayland --drm
```

これで modifier negotiation を無効化して、すべてのバッファを linear で
扱うようにできます。compositor 全体の性能が落ちるので運用には不向きだが、
切り分け用には有効。

```sh
# Chromium 側で modifier を使わない
google-chrome --enable-features=WaylandLinearBuffer
```

(Chromium 内部で linear buffer を強制するフラグ。バージョンに依存)

## まとめ

`eglCreateImage 0x3004` はWayland × NVIDIA の最頻出パターン。

**実用的な解は `--ozone-platform=x11` で Xwayland 経由にすること**。
これは将来 NVIDIA driver の interop が改善するまで現役の回避策です。

長期的には `nvidia-driver-580-open` への移行や、Mesa zink + NVIDIA Vulkan
ICD の組み合わせが代替経路として育つ見込み。

---

**前**: [GPU process crash limit](/troubleshooting/gpu-process-crash/) /
**次**: [既知の問題リスト](/troubleshooting/known-issues/)
