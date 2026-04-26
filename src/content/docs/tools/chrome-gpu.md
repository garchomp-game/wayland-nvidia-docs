---
title: chrome://gpu の読み方
description: Chromium 系ブラウザが提供する GPU 状態ページ。Graphics Feature Status / Driver Information / Problems / Log Messages の解釈
---

`chrome://gpu` は Chrome / Edge / Brave / Opera など Chromium 系ブラウザに
組み込まれた GPU 状態の総合診断ページ。Wayland × NVIDIA で動かないとき、
ここを読まずに闇雲にフラグを足してもラチがあきません。

## アクセス方法

ブラウザを起動して URL バーに以下を入力:

```
chrome://gpu
```

Edge は `edge://gpu`、Brave は `brave://gpu`。すべて同じ Chromium 由来なので
中身は同等。

## ページの構造

上から順に以下のセクションがあります。

```
1. Graphics Feature Status     ← 各 HW 機能の有効/無効
2. Version Information         ← Chrome バージョン、コマンドライン、ANGLE
3. Driver Information          ← Active GPU、GL_RENDERER、ベンダ
4. Driver Bug Workarounds      ← 自動適用された回避策
5. Problems Detected           ← 検出された問題と blocklist 情報
6. ANGLE Features              ← ANGLE 内部機能
7. Dawn Info                   ← WebGPU の状態
8. Compositor Information      ← compositor の挙動
9. Display(s) Information      ← ディスプレイ情報
10. Video Acceleration         ← デコード/エンコード対応コーデック
11. Vulkan Information         ← Vulkan の状態
12. Log Messages               ← GPU process の起動ログ
```

このうち `Graphics Feature Status`、`Driver Information`、`Problems Detected`、
`Log Messages` の 4 セクションがクリティカル。

## Graphics Feature Status の見方

理想状態 (本サイトの Chrome dGPU 化成功時):

```
Canvas: Hardware accelerated
Compositing: Hardware accelerated
Multiple Raster Threads: Enabled
OpenGL: Enabled
Rasterization: Hardware accelerated
Video Decode: Hardware accelerated
Video Encode: Software only. Hardware acceleration disabled
WebGL: Hardware accelerated
WebGPU: Hardware accelerated
WebGPU interop: Hardware accelerated
Vulkan: Disabled
```

| 行 | 意味 | 望ましい状態 |
| --- | --- | --- |
| Canvas | HTML5 `<canvas>` 2D の HW 加速 | Hardware accelerated |
| Compositing | UI 合成の HW 加速 | Hardware accelerated |
| OpenGL | 内部 GL コンテキスト | Enabled |
| Rasterization | ラスタライズ (CSS background, image decode) | Hardware accelerated |
| Video Decode | h.264/h.265/VP9/AV1 デコード | Hardware accelerated |
| Video Encode | エンコード (WebRTC送信、画面録画) | software only でも実用上問題ない |
| WebGL | `<canvas>` WebGL コンテキスト | Hardware accelerated |
| WebGPU | 新しい計算/グラフィクス API | Hardware accelerated |
| Vulkan | Chromium 内部 Vulkan | Disabled でも問題ない (ANGLE-on-OpenGL で代替) |
| Skia Graphite | 新しい Skia バックエンド | 現状 Disabled でOK |
| Direct Rendering Display Compositor | DRDC (シングルバッファ最適化) | NVIDIA 環境では Disabled で正常 |

トラブル発生時の典型 (本サイトケーススタディの初期状態):

```
Canvas: Software only. Hardware acceleration disabled
Direct Rendering Display Compositor: Disabled
Compositing: Software only. Hardware acceleration disabled
OpenGL: Disabled
Rasterization: Software only. Hardware acceleration disabled
Video Decode: Software only. Hardware acceleration disabled
WebGL: Disabled
```

すべて Software only になっていれば、GPU process が立ち上がっていないか、
クラッシュ後 blocklist に入った状態。`Problems Detected` セクションを
確認すべき。

## Driver Information の見方

```
GPU0: VENDOR= 0x10de, DEVICE=0x2191, DRIVER_VENDOR=NVIDIA, DRIVER_VERSION=580.142 *ACTIVE*
GPU1: VENDOR= 0x8086, DEVICE=0x9bc4
Optimus: true
GL implementation parts: (gl=egl-angle,angle=opengl)
GL_VENDOR: Google Inc. (NVIDIA Corporation)
GL_RENDERER: ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2, OpenGL 4.5.0 NVIDIA 580.142)
GL_VERSION: OpenGL ES 3.0 (ANGLE 2.1.27287 git hash: ...)
Ozone platform: x11
GPU process crash count: 0
Sandboxed: true
```

重要な行と意味:

- **GPU0 ... *ACTIVE***: いま active な GPU。NVIDIA (`0x10de`) が active なら
  offload 成功。Intel (`0x8086`) が active なら iGPU で動いている
- **Optimus: true**: Chrome が Optimus 環境を検知。これは情報のみ
- **GL implementation parts: (gl=egl-angle,angle=opengl)**: ANGLE が
  EGL backend を使い、その下が OpenGL になっている (= NVIDIA libGL を呼ぶ)
- **GL_VENDOR / GL_RENDERER**: 実際にロードされた GL 実装の
  ベンダ文字列。`NVIDIA Corporation` なら NVIDIA、`Mesa Intel(R)` なら
  iGPU
- **Ozone platform**: `wayland` / `x11`. NVIDIA proprietary 環境では
  `x11` (= Xwayland) が安定。`wayland` だと dma-buf import で落ちる
- **GPU process crash count**: 0 が理想。1 以上なら何か問題あり、
  3 になると Chrome がそのプロファイルで HW 加速を全停止する

## Problems Detected の見方

トラブルの原因がここに集約されます。

### 軽微な情報行 (無視可)

```
Disable KHR_blend_equation_advanced until cc shaders are updated:
(http://crbug.com/661715)
Applied Workarounds: disable(GL_KHR_blend_equation_advanced)
```

これは driver bug workaround が **適用されている** という情報メッセージで、
実害なし。

### 致命的なエラー (要対処)

```
GPU process was unable to boot: GPU access is disabled due to frequent crashes.
Disabled Features: all
```

これが出ると、すべての HW 機能が止まり Software only に戻ります。
原因は **GPU process が 3 回以上クラッシュしたこと**。クラッシュ原因は
`Log Messages` セクションを見る。

```
Accelerated video decode has been disabled, either via blocklist, about:flags or the command line.
Disabled Features: video_decode
```

`--disable-accelerated-video-decode` フラグや、Chromium の software
rendering list (`software_rendering_list.json`) で GPU が blocklist に
入っている。

```
WebGPU has been disabled via blocklist or the command line.
Disabled Features: webgpu
```

WebGPU が blocklist。`--enable-unsafe-webgpu` で強制有効化可能、ただし
非推奨。

### Blocklist 解除のフラグ

```sh
--ignore-gpu-blocklist          # 全 blocklist 無視 (危険)
--disable-gpu-driver-bug-workarounds  # workaround 全停止 (デバッグ用)
--enable-unsafe-webgpu          # WebGPU を blocklist 無視で有効化
```

## Log Messages の見方

`chrome://gpu` の最下部に GPU process の起動ログが出力されます。
クラッシュ原因の特定に最重要。

### 正常起動時の典型

```
[123:456:0426/200903:WARNING:sandbox/policy/linux/sandbox_linux.cc:405]
  InitializeSandbox() called with multiple threads in process gpu-process.
```

これは Chrome の sandbox 初期化警告で、毎回出ます。問題なし。

### 致命的エラーの典型 (本サイトのケース)

```
[10182:10182:0426/200903:ERROR:ui/ozone/platform/wayland/gpu/wayland_surface_factory.cc:252]
  '--ozone-platform=wayland' is not compatible with Vulkan.
[10182:10182:0426/200903:ERROR:ui/gl/angle_platform_impl.cc:47]
  ImageEGL.cpp:112 (operator()): eglCreateImage failed with 0x00003004
[10182:10182:0426/200903:ERROR:ui/gl/scoped_egl_image.cc:23]
  Failed to create EGLImage: EGL_SUCCESS
[10182:10182:0426/200903:ERROR:ui/ozone/common/native_pixmap_egl_binding.cc:75]
  Unable to initialize binding from pixmap
[10182:10182:0426/200903:ERROR:gpu/command_buffer/service/shared_image/ozone_image_backing.cc:315]
  OzoneImageBacking::ProduceSkiaGanesh failed to create GL representation
[10182:10182:0426/200903:ERROR:components/viz/service/gl/exit_code.cc:13]
  Restarting GPU process due to unrecoverable error. Context was lost.
GpuProcessHost: The GPU process exited with code 8704.
```

**読み方**:

1. `'--ozone-platform=wayland' is not compatible with Vulkan` →
   Wayland ozone 使用中、Vulkan 不可
2. `eglCreateImage failed with 0x00003004` → EGL_BAD_PARAMETER。
   dma-buf import 失敗
3. `OzoneImageBacking::ProduceSkiaGanesh failed` → 内部レンダ表現生成失敗
4. `Restarting GPU process due to unrecoverable error` → クラッシュ
5. `exit code 8704` → クラッシュコード

このパターンが見えたら **`--ozone-platform=x11` に切り替え** が定石。
詳細は [troubleshooting/dma-buf-failure](/troubleshooting/dma-buf-failure/)。

### EGL エラーコード対応表

| Code | 名前 | 意味 |
| --- | --- | --- |
| 0x3000 | EGL_SUCCESS | 成功 |
| 0x3001 | EGL_NOT_INITIALIZED | EGL 未初期化 |
| 0x3002 | EGL_BAD_ACCESS | アクセス拒否 |
| 0x3003 | EGL_BAD_ALLOC | メモリ不足 |
| **0x3004** | **EGL_BAD_PARAMETER** | **パラメータ不正 (modifier 等)** |
| 0x3005 | EGL_BAD_ATTRIBUTE | 属性不正 |
| 0x3006 | EGL_BAD_CONFIG | EGLConfig 不正 |
| 0x3009 | EGL_BAD_DISPLAY | EGLDisplay 不正 |
| 0x300A | EGL_BAD_SURFACE | EGLSurface 不正 |
| 0x3009 | EGL_BAD_NATIVE_WINDOW | window handle 不正 |

`0x3004` が dma-buf interop の頻出エラー。

## Video Acceleration セクション

```
Decoding:
Decode h264 baseline:        16x16 to 4096x4096 pixels
Decode h264 main:            16x16 to 4096x4096 pixels
Decode h264 high:            16x16 to 4096x4096 pixels
Decode vp8:                  16x16 to 4096x4096 pixels
Decode vp9 profile0:         16x16 to 8192x8192 pixels
Decode vp9 profile2:         16x16 to 8192x8192 pixels
Decode hevc main:            16x16 to 8192x8192 pixels
Decode hevc main 10:         16x16 to 8192x8192 pixels
```

NVIDIA の場合、NVDEC で対応するコーデックが列挙されます。空の場合は
HW デコードが使えていない。Mesa の場合は VA-API 経由で iGPU の機能を
使うので Intel UHD Graphics の対応コーデックが見えます。

## Display(s) Information

```
Info: Display[33] bounds=[0,0 1920x1080], workarea=[0,0 1920x1026], scale=1, rotation=0
Color space: {primaries:BT709, transfer:SRGB, matrix:RGB, range:FULL}
Refresh Rate: 143.88 Hz
```

`Refresh Rate` がパネルのリフレッシュレート。Vsync が有効なら
ここを基準にフレームが進みます。VRR 対応モニタ + NVIDIA driver で
G-SYNC が効くと、これが可変になります (MUXless では基本動かない)。

## ANGLE Features セクション

ANGLE は Chrome の GLES → ネイティブ GL 抽象層。100 個近いトグルが
あって、適用された workaround が一覧されます。

特に重要なのは:

```
displayDriverVendor: NVIDIA           ← ANGLE が認識した driver vendor
displayDriverVersion: 580.142
glRendererString: NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2
```

ANGLE が NVIDIA を認識していることを確認。

## Vulkan Information

ANGLE-on-Vulkan を使っている場合のみ意味があります。本サイトの構成では
ANGLE-on-OpenGL なので空。

## Dawn Info (WebGPU)

```
<Unknown GPU>  OpenGLES backend - ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2, OpenGL 4.5.0 NVIDIA 580.142)
[WebGPU Status]
Available

[Adapter Supported Features]
texture-compression-bc, dual-source-blending, ...
```

WebGPU が NVIDIA で動いていることを確認できます。

## チェックリスト

`chrome://gpu` を開いたら確認する順:

1. **GPU process crash count** が 0 か → 1 以上なら Log Messages を確認
2. **Active GPU** が期待通りか → NVIDIA `0x10de` であることを確認
3. **Ozone platform** が `x11` か → `wayland` だと NVIDIA で詰む
4. **GL_RENDERER** に `NVIDIA` 文字列が入っているか
5. **Graphics Feature Status** の主要項目が "Hardware accelerated" か
6. **Problems Detected** に致命的エラーが無いか
7. **Log Messages** にクラッシュ系のエラーが無いか

これだけで 9 割の問題は切り分けできます。

---

**前**: [/proc/&lt;pid&gt;/maps](/tools/proc-maps/) /
**次**: [Chrome レシピ](/apps/chrome/)
