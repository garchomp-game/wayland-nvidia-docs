---
title: Steam とゲーム
description: Steam クライアントと、その配下で動くゲームを NVIDIA dGPU で動かすための設定
---

Steam クライアント自体と、そこから起動するゲームでは事情が異なります。
両方を整理します。

## Steam クライアントの dGPU 化

Steam ランチャーは Chromium ベースの UI を使っており、Web 部分の表示が
重い場合に dGPU が活きます。基本パターンは Chrome 系と同じ。

```sh
# ~/scripts/steam-dgpu
#!/usr/bin/env bash
set -euo pipefail
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/steam "$@"
```

Steam 本体には `--ozone-platform` などの Chromium フラグは渡せません
(Steam ランチャーが自分の引数を解釈するため)。

### Steam の設定 → Web ブラウザバックエンド

Steam 設定 → Interface で「Web ブラウザバックエンド」を変更できます:

- **Steam Default**: 内蔵 Chromium (古い)
- **System Browser**: ホストの Chrome 等を使う

「System Browser」にすると、ストアページの表示は外部ブラウザに渡るため、
Steam クライアント自体の GPU 負荷は減ります。

## ゲームの dGPU 化

Steam ライブラリの個別ゲームに対して、起動オプションで env を仕込みます。

### Steam の起動オプション

Steam ライブラリ → ゲーム右クリック → プロパティ → 一般 → 起動オプション:

```
__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json __VK_LAYER_NV_optimus=NVIDIA_only %command%
```

`%command%` がゲーム本体の起動コマンドのプレースホルダ。

### Proton ゲーム (Windows ゲーム)

Proton (Wine) で動く Windows ゲームの場合も、同じ env で dGPU が選択
されます。Vulkan を使う Windows ゲーム (DXVK / VKD3D) は特に重要:

```
DXVK_HUD=devinfo,fps __NV_PRIME_RENDER_OFFLOAD=1 __VK_LAYER_NV_optimus=NVIDIA_only %command%
```

`DXVK_HUD=devinfo,fps` で、画面左上に DXVK のデバイス名と FPS が表示
されるようになります。NVIDIA GeForce が出ていれば dGPU で動いている
証拠。

### gamemode との併用

Feral の gamemode は CPU governor を performance に変えるツール。
gamemode と offload の併用:

```
gamemoderun __NV_PRIME_RENDER_OFFLOAD=1 __VK_LAYER_NV_optimus=NVIDIA_only %command%
```

または Steam の起動オプション側に gamemode を入れず、`gamemoderun` を
wrapper script に組み込む方法も。

### MangoHud との併用

MangoHud は GPU/CPU 情報を画面に出すオーバーレイ:

```
mangohud __NV_PRIME_RENDER_OFFLOAD=1 __VK_LAYER_NV_optimus=NVIDIA_only %command%
```

MangoHud + gamemode + offload を全部入れる場合:

```
gamemoderun mangohud __NV_PRIME_RENDER_OFFLOAD=1 __VK_LAYER_NV_optimus=NVIDIA_only %command%
```

### Steam Native vs Steam Runtime

Steam は「Steam Linux Runtime」という独自 runtime container 内でゲームを
実行します。env は runtime に伝わるので、起動オプションの env vars は
ゲーム本体まで届きます。

「Steam Native Runtime」(`STEAM_RUNTIME=0`) はホストのライブラリを直接
使うモードで、env も同様に伝わる。

## ゲームの検証

### Vulkan ゲーム

DXVK / VKD3D で動く Windows ゲームは Vulkan を使うので、Vulkan ICD 選択が
正しいか確認:

```sh
DXVK_LOG_LEVEL=info __VK_LAYER_NV_optimus=NVIDIA_only vkcube
# DXVK が NVIDIA を選んでいるか出力で確認
```

### nvidia-smi で確認

ゲーム起動中:

```sh
watch -n 1 nvidia-smi
```

`Processes` セクションにゲーム名が出て、GPU memory が数 GB 使われていれば
dGPU で動いている確実な証拠。

### nvidia-smi -q で詳細

```sh
nvidia-smi -q -d UTILIZATION
```

GPU / encoder / decoder の使用率を細かく見れます。

## ノート PC 特有の問題

### 電力 / 熱

dGPU で重いゲームを動かすと、ノート PC では発熱が問題になります。
Dell G3 の場合、TDP 80W で長時間負荷をかけると thermal throttling が発生
します。CPU と dGPU が同じヒートパイプを共有しているノートでは特に
深刻なので、

- ゲーム設定で fps cap (60fps など)
- 解像度を 1920x1080 → 1600x900 に下げる
- グラフィック品質を下げる

などで負荷を調整。

### バッテリー駆動時

ノート PC のバッテリー駆動時は dGPU の TDP が制限されることがあります
(NVIDIA の Optimus 機能、または BIOS 設定)。Steam の起動オプションでは
これを変えられない。AC 接続を強く推奨。

### sleep からの復帰

ゲームを起動したまま suspend → resume すると、NVIDIA driver の VRAM
保全機能 (`NVreg_PreserveVideoMemoryAllocations=1`) が働きますが、たまに
失敗してゲームがクラッシュすることがあります。長時間プレイ前にセーブ
推奨。

## Wayland セッションでの注意

### XWayland 経由の Vulkan present

Vulkan は X11 (Xwayland) 経由でも Wayland 経由でも動かせますが、
Wayland 直接 present は NVIDIA proprietary だと不安定。Steam ゲームは
基本的に X11 ウィンドウで起動するので Xwayland 経由になり、安定しています。

### Fullscreen window vs exclusive fullscreen

Wayland コンポジタ (KWin) では、true exclusive fullscreen ではなく
borderless fullscreen が使われがちです。これは tearing が出にくい代わりに、
exclusive fullscreen のような遅延ゼロにはなりません。

KWin 6 では `WindowRules` で「特定アプリは exclusive fullscreen」を
強制できます (Plasma System Settings → Window Rules)。

### G-SYNC / VRR

MUXless ノートでは panel が iGPU 直結なので、G-SYNC (NVIDIA dGPU の機能)
は基本的に使えません。VRR は iGPU 側の能力 (Intel UHD は対応していない場合
が多い) に依存。

## チート対策ソフトの問題

EAC (Easy Anti-Cheat) や BattlEye 等のカーネル/ユーザーモードのチート対策
ソフトは、Linux 対応版がないものが多く、Wine/Proton で動かない可能性が
あります。これは offload とは別の問題。
[ProtonDB](https://www.protondb.com/) で動作報告を確認してから購入を推奨。

## まとめ

Steam の dGPU 化は二段階:

1. **Steam クライアント自体**: `~/scripts/steam-dgpu` wrapper で env vars を
   被せる
2. **個別ゲーム**: Steam の起動オプションで `__NV_PRIME_RENDER_OFFLOAD=1
   __VK_LAYER_NV_optimus=NVIDIA_only %command%` を指定

検証は `nvidia-smi` で processes と memory を見るのが確実。

---

**前**: [Electron アプリ](/apps/electron/) /
**次**: [Blender](/apps/blender/)
