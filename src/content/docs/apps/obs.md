---
title: OBS Studio (画面録画 / 配信)
description: OBS の renderer / encoder を NVIDIA dGPU で動かす設定。NVENC で配信、画面キャプチャの注意点
---

OBS は録画・配信の定番ソフト。dGPU 化すると以下のメリットがあります:

1. **NVENC によるハードウェアエンコード** — CPU 負荷が劇的に下がる
2. **シーン合成 / フィルタの GPU 加速** — 複雑なシーンも軽量に
3. **NVIDIA Broadcast 系エフェクト** (背景ぼかし、ノイズ除去) ※Linux 版は限定的

ただし、Wayland セッション + Optimus + NVIDIA は OBS で相互運用問題が
出やすいので、X11 経路を推奨します。

## 基本セットアップ

### Wrapper script

```sh
# ~/scripts/obs-dgpu
#!/usr/bin/env bash
set -euo pipefail
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/obs "$@"
```

### Wayland 強制 X11

OBS は Wayland セッションでも `QT_QPA_PLATFORM=xcb` で強制的に Xwayland
に切り替わります。安定動作のために推奨:

```sh
# ~/scripts/obs-dgpu (改良)
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  QT_QPA_PLATFORM=xcb \
  /usr/bin/obs "$@"
```

### .desktop オーバーライド

```sh
TS=$(date +%s)
cp /usr/share/applications/com.obsproject.Studio.desktop ~/configs/.bak/com.obsproject.Studio.desktop.system.${TS} 2>/dev/null
cp /usr/share/applications/obs.desktop ~/configs/.bak/obs.desktop.system.${TS} 2>/dev/null

for f in /usr/share/applications/com.obsproject.Studio.desktop /usr/share/applications/obs.desktop; do
  [ -f "$f" ] && sed -E 's|^Exec=obs\b|Exec='"$HOME"'/scripts/obs-dgpu|g; s|^Exec=/usr/bin/obs\b|Exec='"$HOME"'/scripts/obs-dgpu|g' \
    "$f" > ~/.local/share/applications/$(basename "$f")
done
update-desktop-database ~/.local/share/applications/
kbuildsycoca6
```

## NVENC エンコード設定

OBS 内で:

設定 → 出力 → 出力モード: 詳細 → 配信タブ:

- **エンコーダ**: `NVIDIA NVENC H.264` または `NVIDIA NVENC HEVC`
- **レート制御**: CBR (配信向け) または CQP (録画向け)
- **ビットレート**: 配信先の規定 (Twitch なら 6000 Kbps 等)
- **Keyframe Interval**: 2
- **プリセット**: P5 (Slow / Quality) または P6 (Slowest / Max Quality)
- **チューニング**: High Quality (録画) または Low Latency (配信)
- **マルチパス**: 2 Passes (P5以上で有効)

### Look-Ahead と Psycho Visual Tuning

これらはGTX 1660 Ti 世代では負荷が大きい場合があるが、品質は大幅に
向上します。試して FPS drop が無ければ ON 推奨。

### NVENC が選択肢に出ない場合

OBS の設定で NVENC が出ない原因:

1. **NVIDIA driver が古い**: NVENC SDK 12 (driver 530+) 必要
2. **OBS が dGPU を見ていない**: 起動時の env vars が届いていない
3. **OBS が古い**: 28.0+ で NVENC v2 対応

確認:

```sh
~/scripts/obs-dgpu --verbose 2>&1 | grep -i "nvenc"
```

## 画面キャプチャ (Screen Capture)

OBS の画面キャプチャは Wayland と X11 で経路が違います。

### Wayland セッションでの画面キャプチャ (PipeWire)

OBS 28+ は Wayland 用に **PipeWire ベースの screen capture** を採用。
セットアップ:

1. `xdg-desktop-portal-kde` がインストールされている (Plasma なら標準)
2. OBS のソース追加で「画面キャプチャ (PipeWire)」を選ぶ
3. 初回はポータル経由で許可ダイアログが出る

PipeWire 経路は dma-buf でフレームを受け取るため、**iGPU で確保された
バッファを OBS の dGPU 側 EGL でインポートする** ことになります。
ここで dma-buf interop の問題が起きると、画面が真っ黒になったり
クラッシュしたりします。

問題が出たら:

```sh
# Pipewire screencast を Memcpy 経由に強制
PIPEWIRE_FORCE_MEMFD=1 ~/scripts/obs-dgpu
```

### X11 経路 (XWayland)

`QT_QPA_PLATFORM=xcb` で Xwayland 経由にした場合、X11 のスクリーン
キャプチャ機能 (`XSHM`) が使えます。OBS のソース → 「画面キャプチャ (XSHM)」。

X11 → Xwayland → KWin の経路で frame をコピーするので overhead は
あるが、**dma-buf interop の問題は出ない**。安定優先ならこちら。

### KMS direct capture (NVIDIA Linux で動かないことが多い)

`obs-vkcapture` などの直接 KMS バッファアクセスは NVIDIA proprietary +
Wayland では基本動かないので使わない。

## ゲームキャプチャ (Window Capture)

特定のゲーム/アプリのウィンドウだけをキャプチャする機能。

- **Wayland セッション**: `xdg-desktop-portal-kde` 経由で window capture
- **X11 セッション**: 従来の XComposite capture

dGPU で動いているゲーム (e.g. Steam の Proton ゲーム) を iGPU で動いている
OBS でキャプチャすると、ここでも dGPU↔iGPU バッファコピーが発生します。

## 仮想カメラ

OBS の仮想カメラ機能 (`v4l2loopback`) は配信を WebRTC アプリに流すのに
便利:

```sh
sudo apt install v4l2loopback-dkms
sudo modprobe v4l2loopback exclusive_caps=1 video_nr=10 card_label="OBS Cam"
```

OBS の「ツール」→「仮想カメラ」を開始すると、`/dev/video10` から流れます。

## トラブルシューティング

### OBS が起動しない / 真っ黒画面

```sh
~/scripts/obs-dgpu --verbose 2>&1 | tee /tmp/obs.log
```

`OpenGL ERROR` で落ちている場合は env vars 関連、`Wayland` 関連エラーは
`QT_QPA_PLATFORM=xcb` で逃がす。

### NVENC エンコードが途中で止まる

H.264/H.265 同時に複数セッションを使うと、消費者向け GPU では2 セッション
までの制限あり (NVIDIA の人為的制限)。回避策として
[keylase/nvidia-patch](https://github.com/keylase/nvidia-patch) パッチ
(自己責任) があるが、本サイトでは推奨しない。

### 録画ファイルが破損する

ディスク I/O が間に合っていない可能性。録画フォーマットを `mkv` (途中で
止まっても再生可能) に変更:

設定 → 出力 → 録画 → フォーマット: `mkv`

または NVMe SSD に録画。

### 4K 録画で FPS drop

GTX 1660 Ti の NVENC は 4K60 を圧縮可能だが、シーンの GPU 描画 (合成、
フィルタ) と並行で走らせると thermal throttling で FPS が落ちることが
あります。1080p60 が現実的。

## 検証

OBS 起動中:

```sh
nvidia-smi
```

表示すべき:

- `obs` プロセスが C+G (compute + graphics) として登録
- power 30-50W (録画/配信中)
- VRAM 1-2GB
- `Encoder` 列に NVENC 利用率が出ている (`nvidia-smi -q -d UTILIZATION`)

### NVENC セッション数の確認

```sh
nvidia-smi -q -d UTILIZATION | grep -A 3 -i "encoder"
```

`Encoder` 行が `100%` 近ければエンコードフル稼働。

## まとめ

OBS の dGPU 化:

1. wrapper script で offload env vars
2. `QT_QPA_PLATFORM=xcb` で Xwayland 経由 (推奨)
3. NVENC エンコーダで負荷を CPU から dGPU に移す
4. 画面キャプチャは Pipewire (Wayland) または XSHM (X11)

NVIDIA NVENC が活きると CPU 負荷が劇的に下がるので、ノート PC の負荷分散に
特に有効。

---

**前**: [Blender](/apps/blender/) /
**次**: [Black Screen Recovery](/troubleshooting/black-screen-recovery/)
