---
title: Chrome / Chromium フラグリファレンス
description: GPU/Wayland/Ozone まわりで使う Chromium コマンドラインフラグの一覧
---

Chrome / Chromium / Edge / Brave / Opera / Electron アプリで効く、GPU と
Wayland 関連の主要フラグ。すべて Chromium 由来。

## Ozone (display backend) 選択

### `--ozone-platform=<platform>`

| 値 | 意味 |
| --- | --- |
| `x11` | X11 (Xwayland 経由可) |
| `wayland` | Wayland native |
| `headless` | headless モード用 |

NVIDIA proprietary 環境では `x11` 推奨 (本サイトの Chrome レシピ)。

### `--ozone-platform-hint=<platform>`

`auto` だと「Wayland セッションなら Wayland、そうでなければ X11」を自動
選択。`--ozone-platform=` を強制すると hint は無視される。

## ANGLE backend

### `--use-angle=<backend>`

| 値 | 意味 |
| --- | --- |
| `gl` | ANGLE on native OpenGL (GLVND 経由) |
| `gles` | ANGLE on OpenGL ES |
| `vulkan` | ANGLE on Vulkan |
| `swiftshader` | CPU rendering |
| `default` | 自動選択 |

NVIDIA + X11 で安定なのは `gl`。本サイトのレシピがこれを採用。

### `--use-gl=<impl>`

| 値 | 意味 |
| --- | --- |
| `angle` | ANGLE 経由 (デフォルト) |
| `desktop` | legacy native GL (deprecated) |
| `swiftshader` | CPU rendering |
| `disabled` | GL を使わない |

`--use-gl=desktop` は古いフラグ、現代の Chrome では `--use-angle=gl` が
推奨。

## GPU 機能 enable/disable

### `--enable-features=<feature1>,<feature2>,...`

GPU 関連で有用なもの:

| Feature | 効果 |
| --- | --- |
| `Vulkan` | Vulkan を内部レンダラに使う (まだ実験的) |
| `VaapiVideoDecoder` | VA-API 経由のビデオデコード (Intel/AMD) |
| `VaapiVideoEncoder` | VA-API 経由のビデオエンコード |
| `VaapiIgnoreDriverChecks` | VA-API driver の互換チェックを skip |
| `AcceleratedVideoDecoder` | HW ビデオデコード全般 |
| `AcceleratedVideoEncoder` | HW ビデオエンコード全般 |
| `WebRtcUseGpuMemoryBufferVideoFrames` | WebRTC で GPU 経由 |
| `UseChromeOSDirectVideoDecoder` | ChromeOS direct decoder |
| `WebGPUDeveloperFeatures` | WebGPU の追加機能 |

### `--disable-features=<feature1>,<feature2>,...`

無効化したいときに使う。

### `--enable-gpu-rasterization`

GPU で raster (SVG, CSS background) を行う。デフォルトで ON だが明示的に
有効化したい場合。

### `--enable-zero-copy`

GPU テクスチャを zero-copy で渡す。低レイテンシ。

### `--enable-native-gpu-memory-buffers`

GBM 経由のメモリバッファを使う。Wayland では効果あり。

## Vulkan 関連

### `--enable-features=Vulkan`

ANGLE の Vulkan backend を有効化。`--use-angle=vulkan` と併用。

```sh
chrome --use-angle=vulkan --enable-features=Vulkan
```

NVIDIA proprietary + Wayland では不安定。

### `--enable-unsafe-webgpu`

WebGPU を blocklist 無視で有効化。試験運用向け。

## Sandbox 関連

### `--no-sandbox`

GPU process と renderer の sandbox を全停止。**セキュリティ上推奨しない**。
デバッグ時のみ。

### `--disable-gpu-sandbox`

GPU process だけ sandbox を切る。

### `--enable-logging=stderr --v=1`

詳細ログを stderr に出す。トラブル切り分け時に有用。

## GPU process 制御

### `--gpu-startup-dialog`

GPU process 起動時にダイアログを出して止まる。gdb attach 用。

### `--ignore-gpu-blocklist`

GPU 機能の blocklist (driver bug 既知の組合せ) を無視。**推奨されないが、
新ハードウェアで blocklist 仕掛け中の場合に有効**。

### `--disable-gpu-driver-bug-workarounds`

driver bug workaround を全停止。新 driver で問題が解決していることを
確認するときに使う。

## Wayland 関連

### `--ozone-platform=wayland`

Wayland native ozone。NVIDIA で動かないことが多い (詳細
[dma-buf-failure](/troubleshooting/dma-buf-failure/))。

### `--enable-features=WaylandWindowDecorations`

Wayland サーバーサイドの装飾を使う。GTK/Qt 系のウィンドウ装飾と統合。

### `--enable-features=WaylandLinearBuffer` (バージョン依存)

Wayland surface に linear buffer を強制。modifier negotiation を回避。

## Profile / 起動関連

### `--user-data-dir=<path>`

プロファイルディレクトリを指定。検証時に fresh profile を使うのに必須。

```sh
google-chrome --user-data-dir=/tmp/test-profile chrome://gpu
```

### `--no-first-run`

初回起動ダイアログをスキップ。

### `--no-default-browser-check`

デフォルトブラウザチェックをスキップ。

### `--new-window`

既存 Chrome に追加する代わりに新しいウィンドウを作る。

### `--incognito`

シークレットモードで起動。

## デバッグ / 検証

### `--enable-logging=stderr --vmodule=<filter>=<level>`

詳細ログ。例:

```sh
chrome --enable-logging=stderr --vmodule="*gpu*=2,*ozone*=1"
```

### `--dump-dom <url>`

ヘッドレスモードで指定 URL の DOM を stdout に出して終了。

```sh
chrome --headless=new --dump-dom https://example.com
```

(Chrome 147 では chrome:// URL に対しては正常動作しないバージョンがある)

### `--remote-debugging-port=<port>`

DevTools Protocol を listen させる。CDP 経由でアプリを制御できる。

### `--screenshot=<path>`

ヘッドレスでページをキャプチャ。

## チートシート

最終形 (NVIDIA dGPU を Wayland セッションで安定動作させる Chrome):

```sh
__NV_PRIME_RENDER_OFFLOAD=1 \
__GLX_VENDOR_LIBRARY_NAME=nvidia \
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
__VK_LAYER_NV_optimus=NVIDIA_only \
google-chrome \
  --ozone-platform=x11 \
  --use-angle=gl
```

検証用 (chrome://gpu を fresh profile で確認):

```sh
google-chrome \
  --user-data-dir=/tmp/test-profile \
  --no-first-run \
  --no-default-browser-check \
  --new-window chrome://gpu
```

詳細ログ (トラブル時):

```sh
google-chrome \
  --enable-logging=stderr \
  --vmodule="*gpu*=2,*ozone*=1" \
  2>&1 | tee /tmp/chrome.log
```

## chrome://flags

UI から有効化できるフラグもあります。`chrome://flags` で検索:

- "Override software rendering list" → `--ignore-gpu-blocklist` 相当
- "Vulkan" → ANGLE Vulkan backend
- "WebGPU Developer Features" → 実験的 WebGPU
- "Hardware media key handling" → メディアキー対応
- "Preferred Ozone platform" → 起動時 ozone 選択

ただし `chrome://flags` 経由は version-dependent でフラグ名が変わるので、
コマンドライン引数のほうが安定。

---

**前**: [環境変数リファレンス](/reference/env-vars/) /
**次**: [カーネルパラメータ](/reference/kernel-params/)
