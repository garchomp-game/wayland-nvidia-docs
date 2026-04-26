---
title: Blender (CUDA / OptiX)
description: Blender の Cycles レンダリングと Eevee viewport を NVIDIA dGPU で動かす設定
---

Blender は二つの軸で dGPU を使えます:

1. **Cycles レンダリング**: CUDA または OptiX バックエンド (オフロード非依存)
2. **Eevee viewport**: OpenGL 描画 (offload 経路)

それぞれ仕組みが異なるので、両方押さえます。

## Cycles レンダリング (CUDA / OptiX)

Cycles は CPU/GPU 両方でレンダリング可能。GPU バックエンドに **CUDA**
(全 NVIDIA GPU 対応) または **OptiX** (RT cores 搭載 = RTX 系で高速化) を
使えます。

### Blender 内部の設定

Blender 起動 → Edit → Preferences → System:

- **Cycles Render Devices** で `CUDA` または `OptiX` を選択
- 表示される GPU リストの中から GTX 1660 Ti のチェックボックスを ON

GTX 1660 Ti は Turing 世代だが RT cores を持たないので、OptiX denoiser のみ
利用可能 (rendering 自体は CUDA で行う)。RTX 20xx 以降なら OptiX でフル活用。

### CUDA / OptiX は offload 不要

CUDA や OptiX は GPGPU API で、`/dev/nvidia0` を直接開いて compute kernel を
投げます。**OpenGL の `__NV_PRIME_RENDER_OFFLOAD` とは別経路**で動きます。

つまり Blender を `prime-select on-demand` 状態のまま普通に起動するだけで、
Cycles の GPU レンダリングは NVIDIA dGPU で動きます (env vars 不要)。

```sh
$ blender    # 普通に起動するだけ
# F12 でレンダー開始
# nvidia-smi で blender process が C (Compute) として表示される
```

### nvidia-smi で確認

```sh
nvidia-smi
```

レンダリング中:

```
| 0  NVIDIA GeForce GTX 1660 Ti  | 60W/80W | 5500MiB/6144MiB | 95% |
| 12345  C  blender                                    5500MiB |
```

`Type=C` で blender process が表示され、VRAM 使用量とパワーが上がる。
Cycles の典型負荷だと TDP 上限に張り付く。

## Eevee viewport (OpenGL)

Eevee は real-time renderer で OpenGL を使います。viewport (3D ビュー) の
描画もここを通る。

Eevee viewport を dGPU で動かしたい場合は通常の offload 経路:

```sh
# ~/scripts/blender-dgpu
#!/usr/bin/env bash
set -euo pipefail
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/blender "$@"
```

複雑な viewport (大量のジオメトリ、SSR、SSAO 効きまくり) では iGPU だと
重く、dGPU で動かすと劇的に変わります。

### Wayland native vs Xwayland

Blender 4.x は Wayland native で動きます (`--wayland-native`)。NVIDIA
proprietary 環境では、Wayland native だと viewport の更新がたまにおかしく
なる報告があります。安定優先なら Xwayland 経由:

```sh
# 環境変数で X11 強制
SDL_VIDEODRIVER=x11 GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb \
  ~/scripts/blender-dgpu
```

または Blender 起動引数 `--no-window-focus` を試す。

### Vulkan backend

Blender 4.2+ では Vulkan backend がプレビュー実装されています:

```sh
~/scripts/blender-dgpu --backend vulkan
```

NVIDIA Vulkan ICD は安定しているので、これは比較的問題なく動きます。

## .desktop オーバーライド

```sh
TS=$(date +%s)
cp /usr/share/applications/blender.desktop ~/configs/.bak/blender.desktop.system.${TS}
sed -E 's|^Exec=blender %f|Exec='"$HOME"'/scripts/blender-dgpu %f|g; s|^Exec=/usr/bin/blender|Exec='"$HOME"'/scripts/blender-dgpu|g' \
  /usr/share/applications/blender.desktop > ~/.local/share/applications/blender.desktop
update-desktop-database ~/.local/share/applications/
kbuildsycoca6
```

## 検証

### viewport だけ dGPU か?

```sh
~/scripts/blender-dgpu &
sleep 5
APPPID=$(pgrep -x blender)
grep -oE "/[^ ]*lib(GLX|nvidia)[^ ]*\.so[^ ]*" /proc/$APPPID/maps | sort -u
```

`libGLX_nvidia.so` が見えれば viewport は NVIDIA path。

### Cycles レンダリングが GPU か?

レンダー中に:

```sh
nvidia-smi --query-gpu=power.draw,utilization.gpu --format=csv,noheader
```

70-80W、95-100% util なら確実に GPU レンダ。CPU レンダなら power は
変動小、util は 0% に近い。

## メモリ管理

GTX 1660 Ti のような 6GB モデルだと、複雑なシーンで VRAM 不足が起きやすい。
Cycles の設定:

- **Tile size**: 256 → 128 (タイル小さく) で VRAM 節約
- **CPU + GPU**: ハイブリッドレンダで CPU メモリも使う
- **Persistent Data**: ON にするとシェーダ再コンパイルがスキップされ高速化、
  ただし VRAM 消費が増える

### Out of memory 時のフォールバック

Cycles は VRAM 不足時に自動でホストメモリにスワップしますが、
劇的に遅くなります。`nvidia-smi` で memory usage が 90% 超えていたら
シーン軽量化を検討。

## OptiX denoiser

Turing (16xx 含む) でも OptiX denoiser だけは使えます。Cycles の
ノイズ除去設定で:

- Render → Sampling → Denoise → OptiX (RTX 系のみ高品質)

GTX 1660 Ti は Turing なので OptiX 自体は動きますが、AI denoising は
Tensor cores (RTX 20xx 以降) が無いと品質劣化。普通の Denoise を使うのが
無難。

## トラブルシューティング

### Cycles で GPU が表示されない

Edit → Preferences → System の "Cycles Render Devices" で `None` か
`OptiX/CUDA available but no devices` が出る。原因:

1. NVIDIA driver が古い (CUDA 11+ 必要)。`nvidia-smi` の `CUDA Version` 確認
2. CUDA toolkit がインストールされていない。Blender は内蔵 CUDA を使うので
   通常は不要だが、稀に追加で必要。`apt install nvidia-cuda-toolkit`
3. compute capability の不整合。古い Blender で新しい dGPU、または逆

### Blender がクラッシュ

`~/.config/blender/<version>/config/userpref.blend` が壊れた可能性。
Blender を `--factory-startup` で起動して切り分け:

```sh
~/scripts/blender-dgpu --factory-startup
```

### Wayland で viewport が描画されない

Blender 4.x の Wayland 実装は時々問題を起こす。Xwayland に逃がす:

```sh
QT_QPA_PLATFORM=xcb GDK_BACKEND=x11 ~/scripts/blender-dgpu
```

## まとめ

Blender の dGPU 利用は二経路:

- **Cycles レンダ (CUDA/OptiX)**: env vars 不要。Blender の preferences で
  GPU を選ぶだけ
- **Eevee viewport (OpenGL)**: 通常の offload 経路。wrapper script で env vars

両方を有効化することで、編集中も最終レンダもすべて dGPU で完結します。

---

**前**: [Steam](/apps/steam/) /
**次**: [OBS Studio](/apps/obs/)
