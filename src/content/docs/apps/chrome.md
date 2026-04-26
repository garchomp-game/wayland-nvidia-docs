---
title: Google Chrome / Chromium
description: Plasma 6 + NVIDIA proprietary 環境で Chrome / Chromium を dGPU で安定稼働させるレシピ
---

本サイトのケーススタディで実際に成功した、Google Chrome 147 を NVIDIA dGPU で
動かす完全レシピ。Chromium、Edge、Brave、Opera など同系統のブラウザにも
そのまま応用できます。

## 前提

- Wayland セッション (`XDG_SESSION_TYPE=wayland`)
- NVIDIA proprietary driver (Mesa + nouveau ではない)
- `prime-select on-demand` または `nvidia` (どちらでも)
- iGPU 側 Mesa が正常に動作

## Wrapper script

`~/scripts/chrome-dgpu`:

```sh
#!/usr/bin/env bash
# chrome-dgpu — launch Google Chrome via NVIDIA PRIME render offload.
set -euo pipefail

CHROME_BIN=${CHROME_BIN:-/usr/bin/google-chrome-stable}
[ -x "$CHROME_BIN" ] || { echo "$CHROME_BIN not executable" >&2; exit 127; }

# Wayland ozone + NVIDIA proprietary EGL の dma-buf interop は壊れる
# (eglCreateImage 0x3004 で gpu-process が落ちる) ため、Xwayland 経由に固定。
# Xwayland 経路は Wayland text-input が使えないので、fcitx5 用の env も
# 併せて設定する (詳細: troubleshooting/ime-broken-on-xwayland)。
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  GTK_IM_MODULE=fcitx \
  QT_IM_MODULE=fcitx \
  XMODIFIERS=@im=fcitx \
  "$CHROME_BIN" \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

実行可能化:

```sh
chmod +x ~/scripts/chrome-dgpu
```

### フラグの意味

| フラグ | 役割 |
| --- | --- |
| `--ozone-platform=x11` | Wayland native ではなく Xwayland 経由で動かす |
| `--use-angle=gl` | ANGLE のバックエンドにネイティブ OpenGL を選ぶ |

### env vars の意味

| 変数 | 役割 |
| --- | --- |
| `__NV_PRIME_RENDER_OFFLOAD=1` | NVIDIA driver に PRIME offload で初期化させる |
| `__GLX_VENDOR_LIBRARY_NAME=nvidia` | GLX dispatcher に NVIDIA を選ばせる (Xwayland経路) |
| `__EGL_VENDOR_LIBRARY_FILENAMES=...` | EGL ICD として NVIDIA を選ばせる |
| `__VK_LAYER_NV_optimus=NVIDIA_only` | NVIDIA Vulkan ICD が iGPU を列挙しないようにする |
| `GTK_IM_MODULE=fcitx` | GTK 統合経由の IME に fcitx を選ぶ |
| `QT_IM_MODULE=fcitx` | Qt 統合経由の IME に fcitx を選ぶ |
| `XMODIFIERS=@im=fcitx` | XIM サーバ名として fcitx を指定 |

### IME (fcitx5 等) のセッション全体への適用

wrapper だけでなく、セッション全体で同じ env を有効にしたい場合 (Steam,
Discord 等の他 Xwayland アプリのため):

```sh
mkdir -p ~/.config/plasma-workspace/env
cat > ~/.config/plasma-workspace/env/fcitx5.sh <<'EOF'
#!/bin/sh
export GTK_IM_MODULE=fcitx
export QT_IM_MODULE=fcitx
export XMODIFIERS=@im=fcitx
EOF
chmod +x ~/.config/plasma-workspace/env/fcitx5.sh
```

ログアウト → 再ログインで反映。詳細は
[fcitx5 / IME が Xwayland 経路で効かない](/troubleshooting/ime-broken-on-xwayland/)。

## .desktop オーバーライド

system 側:

```sh
ls /usr/share/applications/ | grep -i chrome
# google-chrome.desktop
# com.google.Chrome.desktop
```

両方を override します:

```sh
TS=$(date +%s)
mkdir -p ~/configs/.bak ~/.local/share/applications

for src in /usr/share/applications/google-chrome.desktop \
           /usr/share/applications/com.google.Chrome.desktop; do
  base=$(basename "$src")
  cp "$src" ~/configs/.bak/${base}.system.${TS}
  sed -E 's|^Exec=/usr/bin/google-chrome-stable\b|Exec='"$HOME"'/scripts/chrome-dgpu|g' \
    "$src" > ~/.local/share/applications/${base}
done

# Plasma キャッシュ更新
update-desktop-database ~/.local/share/applications/
kbuildsycoca6
```

確認:

```sh
grep ^Exec= ~/.local/share/applications/google-chrome.desktop
# Exec=/home/garchompgame/scripts/chrome-dgpu %U
# Exec=/home/garchompgame/scripts/chrome-dgpu
# Exec=/home/garchompgame/scripts/chrome-dgpu --incognito
```

## 検証

### 1. wrapper を直接走らせる

```sh
~/scripts/chrome-dgpu
```

普通に Chrome が立ち上がれば OK。

### 2. chrome://gpu でステータス確認

URL バーに `chrome://gpu` を入力。期待される表示:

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
GL_RENDERER: ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2, OpenGL 4.5.0 NVIDIA 580.142)
Ozone platform: x11
GPU process crash count: 0
```

詳しい読み方は [chrome://gpu の読み方](/tools/chrome-gpu/) で。

### 3. nvidia-smi で電力確認

Chrome を起動した状態で:

```sh
nvidia-smi
```

`Processes` セクションに `chrome` の PID が `Type=G` (Graphics) として
表示され、GPU メモリが 50-100MiB 使われていれば成功。

### 4. WebGL 重い場面で電力上昇を確認

```sh
~/scripts/chrome-dgpu https://webglsamples.org/aquarium/aquarium.html?numFish=2000
```

起動後数秒、別端末で:

```sh
watch -n 0.5 nvidia-smi --query-gpu=power.draw,utilization.gpu --format=csv,noheader
```

魚を 2000 匹くらい泳がせると、20W前後 / 40-50% util まで上がるはず。
本サイトの環境で実測 21.6 W / 42% でした。

## なぜ Wayland ozone は使えないのか

Wayland ozone (`--ozone-platform=wayland`) で動かすと、GPU process が
KWin Wayland から渡される dma-buf を import しようとして失敗します。

```
[ERROR:ui/gl/angle_platform_impl.cc:47] eglCreateImage failed with 0x00003004
```

→ `EGL_BAD_PARAMETER`。NVIDIA proprietary EGL が Mesa が確保した
linux_dmabuf_v1 buffer の format/modifier を解釈できない。

詳細は [troubleshooting/dma-buf-failure](/troubleshooting/dma-buf-failure/) と
[講義 06 EGL/GBM/dma-buf](/lectures/06-egl-gbm-dmabuf/)。

将来 NVIDIA driver と Mesa の dma-buf interop が改善されれば、
`--ozone-platform=wayland` も使えるようになる見込みです。それまでは
Xwayland 経路 (`--ozone-platform=x11`) が安全です。

## 追加で有効にしたいフラグ

### Vulkan (実験的)

```sh
--use-angle=vulkan --enable-features=Vulkan
```

NVIDIA Vulkan ICD は Wayland surface への present で問題が出るため、
Xwayland 経由でも不安定なことが多い。`Vulkan: Disabled` のままでも実用上
問題なし。

### Video Encode (NVENC)

```sh
--enable-features=AcceleratedVideoEncoder
```

WebRTC や `getDisplayMedia` で hardware encode を使う場合に意味あり。
通常閲覧では不要。

### VA-API video decode

```sh
--enable-features=VaapiVideoDecoder,VaapiIgnoreDriverChecks
```

NVIDIA proprietary path では既に NVDEC が効いているので不要。
`Hardware accelerated` で動いていれば、これは付けない方が安定。

### Wayland ozone を将来再挑戦したいとき

```sh
--ozone-platform=wayland --enable-features=AcceleratedVideoDecodeLinuxGL
```

NVIDIA driver 600 系 + KWin 6.5 以降などで状況が変わる可能性があるので、
時々試して `chrome://gpu` の `GPU process crash count` を確認する。

## トラブルシューティング

### chrome://gpu がすべて "Software only" になる

→ GPU process が連続クラッシュ。前回のセッションの状態を引きずっている
場合、Chrome を完全終了 (タスクトレイ常駐含む) してから再起動。

### "GPU access is disabled due to frequent crashes"

→ 同じく連続クラッシュ後の lockout。Chrome 完全終了 + 再起動で解消。
それでも残る場合は `~/.config/google-chrome/` の他のセッションが残っている
可能性。`pgrep -af google-chrome` で全部殺してからもう一度。

### Active GPU が Intel になる

→ env vars が wrapper 経由で届いていない可能性。

```sh
~/scripts/chrome-dgpu --enable-logging=stderr 2>&1 | head -30
```

で env が反映されているか確認。

### Active GPU が NVIDIA だが nvidia-smi に出ない

→ Chrome の GPU process が graphics context を作る前にエラーで死んでいる
可能性。`Log Messages` セクションを確認。

### renderD128 が render-node-override に出る

`Driver Information` の `Command Line` に
`--render-node-override=/dev/dri/renderD128` (iGPU) と書いてあっても、
実際の GL 描画は NVIDIA で行われていれば問題ありません。これはバッファ
共有用に iGPU の render node も開くだけ。

## Electron 系アプリへの応用

Discord、VS Code、Slack、Spotify などの Electron 系アプリは内部 Chromium を
使っているので、同じ wrapper パターンが使えます。

```sh
# discord-dgpu
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/discord \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

詳細は [Electron アプリ](/apps/electron/) で。

---

**次**: [Electron アプリ全般](/apps/electron/) /
[Steam](/apps/steam/)
