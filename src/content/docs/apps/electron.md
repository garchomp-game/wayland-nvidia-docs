---
title: Electron アプリ全般 (Discord, VS Code, Slack, etc.)
description: 内部 Chromium を使う Electron 系アプリを dGPU 化するパターン。Snap / Flatpak / deb のバリエーション
---

Discord、Visual Studio Code、Slack、Spotify、Obsidian、Notion、1Password、
GitHub Desktop、Microsoft Teams など多くの「ネイティブ風」 Linux アプリは
内部で Electron (= Chromium + Node.js) を使っています。

Chromium ベースなので、[Chrome レシピ](/apps/chrome/) と同じパターンで
dGPU 化できますが、配布形態 (deb / Snap / Flatpak / AppImage) ごとに
若干の差があります。

## 共通するパターン

### Wrapper script のテンプレ

```sh
#!/usr/bin/env bash
# <app>-dgpu — launch <app> via NVIDIA PRIME render offload
set -euo pipefail
BIN=${BIN:-<app の実行パス>}
[ -x "$BIN" ] || { echo "$BIN not executable" >&2; exit 127; }

exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  "$BIN" \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

Electron 22 (Chromium 108) 以降のアプリは Chrome と同じ Chromium フラグを
受け付けます。古い Electron (≤ 14) は `--ozone-platform=x11` を
認識しないことがある (この場合は Xwayland 強制を別の方法で行う必要あり)。

### 配布形態別の起動パス

| 配布 | 起動パス例 |
| --- | --- |
| deb (公式) | `/usr/bin/code`、`/usr/bin/discord`、`/usr/bin/slack` |
| Snap | `/snap/bin/<app>` (実体は `/snap/<app>/current/...`) |
| Flatpak | `flatpak run <app-id>` |
| AppImage | 任意のパス。実行可能 .AppImage |

Snap / Flatpak は sandbox 内で動くため、env vars が伝わるかは
個別確認が必要です。

## VS Code (deb版)

```sh
# ~/scripts/code-dgpu
#!/usr/bin/env bash
set -euo pipefail
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/code \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

`.desktop` 上書き:

```sh
TS=$(date +%s)
cp /usr/share/applications/code.desktop ~/configs/.bak/code.desktop.system.${TS}
sed -E 's|^Exec=/usr/share/code/code\b|Exec='"$HOME"'/scripts/code-dgpu|g; s|^Exec=/usr/bin/code\b|Exec='"$HOME"'/scripts/code-dgpu|g' \
  /usr/share/applications/code.desktop > ~/.local/share/applications/code.desktop
```

VS Code は重い処理 (大規模ワークスペースの IntelliSense や Live Share)
のときに dGPU を使うと体感が変わります。Code OSS / VSCodium も同じ手順。

### code 内蔵 Chromium が古い場合

VS Code の Chromium は更新ペースが Chrome 本体より遅いです。
Help → About でバージョン確認できます (Chrome 100+ なら問題なし)。

## Discord (deb版)

```sh
# ~/scripts/discord-dgpu
#!/usr/bin/env bash
set -euo pipefail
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

Discord 公式 deb は `/usr/bin/discord` がランチャースクリプト。
そのスクリプトが本体 (`/usr/share/discord/Discord`) を呼ぶ。
`/usr/share/discord/Discord` 直接呼びでも動く。

ストリーミング機能 (画面共有、ビデオ通話) で NVENC を使いたい場合は
追加で:

```
--enable-features=AcceleratedVideoEncoder,WebRtcUseGpuMemoryBufferVideoFrames
```

## Slack (deb版)

```sh
# ~/scripts/slack-dgpu
#!/usr/bin/env bash
set -euo pipefail
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/slack \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

Slack はビデオ通話 (Huddle) でも NVENC を使うので、エンコード負荷が
気になるなら有効。

## Snap 版アプリの注意

Snap 版 (`snap install discord` 等) は **strict confinement** の中で動くため、
env vars が外から渡らない場合があります。

```sh
# snap で env が伝わるかテスト
snap run --shell discord
$ env | grep __NV
# 何も出ない場合、snap の confinement が削っている
```

回避策:

1. **deb 版に切り替える** (公式サイトから .deb を入手)
2. snap の `--devmode` (sandbox 緩和、セキュリティ低下)
3. snap 内部の wrapper scripts を編集 (snap update で消えるので推奨しない)

本サイトは原則として deb / Flatpak を選ぶことを推奨します。

## Flatpak 版アプリ

Flatpak は portal 経由で env vars を制御できます。

```sh
# flatpak ベースで dgpu offload
flatpak run \
  --env=__NV_PRIME_RENDER_OFFLOAD=1 \
  --env=__GLX_VENDOR_LIBRARY_NAME=nvidia \
  --env=__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  --env=__VK_LAYER_NV_optimus=NVIDIA_only \
  com.discordapp.Discord \
  --ozone-platform=x11 --use-angle=gl
```

ただし Flatpak のサンドボックスは GPU device access も制限することがあるので、
permission 設定 (`flatpak override`) で `--device=dri` が必要な場合あり:

```sh
sudo flatpak override --device=dri com.discordapp.Discord
```

NVIDIA の userspace ライブラリ (libGLX_nvidia.so) を見せるには Flatpak の
NVIDIA runtime extension がインストールされている必要があります:

```sh
flatpak install flathub org.freedesktop.Platform.GL.nvidia-580-142
```

## AppImage 版アプリ

AppImage は単体実行可能ファイルで、env はホスト側のものをそのまま継承。
wrapper script で env を被せれば普通に動く:

```sh
#!/usr/bin/env bash
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  ~/Apps/MyApp.AppImage --ozone-platform=x11 --use-angle=gl "$@"
```

## Electron 自体の制約

### Electron Forge / Builder で作られた古いアプリ

Electron 19 以前で作られたアプリは ozone 周りのフラグが効かないことが
あります。`--use-gl=desktop` (legacy GL backend) で逃げる:

```sh
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  /path/to/old-electron-app --use-gl=desktop "$@"
```

### App-specific blocklist

Electron アプリの一部は、内部で「特定 GPU を blocklist にする」処理を
持つことがあります。`chrome://gpu` 相当の内部ページが見えるアプリ
(VS Code は `Help > Toggle Developer Tools` から `chrome://gpu` を
開ける) なら確認可能。

## 検証

通常の Chrome と同じく、

```sh
~/scripts/<app>-dgpu &
sleep 3
nvidia-smi    # Processes に <app> が出るか
```

または `/proc/<pid>/maps` で `libGLX_nvidia` を確認。

## まとめ

Electron アプリの dGPU 化は基本的に [Chrome](/apps/chrome/) のレシピを
そのまま適用できます。違いは:

- 配布形態によって env vars 通達経路が違う (Snap/Flatpak は要工夫)
- Electron バージョンが古いとフラグが効かないことがある
- アプリ固有の起動スクリプトを介する場合、その内側まで env が届くかを確認

deb 版で配布されているなら、Chrome と全く同じ流れで OK。

---

**前**: [Chrome](/apps/chrome/) /
**次**: [Steam](/apps/steam/)
