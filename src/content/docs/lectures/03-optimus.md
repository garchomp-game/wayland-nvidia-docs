---
title: "講義 03: Optimus と PRIME"
description: NVIDIA Optimus の MUX/MUXless ハードウェア差、PRIME render offload、reverse PRIME を整理する
---

ノート PC で NVIDIA dGPU を扱うときに必ず出会うのが **Optimus** という単語と、
それに対する Linux 側の解 **PRIME** です。両者の構造を理解せずにフラグや
環境変数を弄ると、永遠に「動いた / 動かない」のガチャから抜け出せません。

## Optimus とは

NVIDIA Optimus は「GPU を必要なときだけ起こして使い、普段は iGPU だけで
動かす」ハイブリッド GPU 機構の総称です。2010 年頃 (GeForce 400 シリーズ
世代) に登場し、現在のほぼ全ての NVIDIA dGPU 搭載ノート PC に採用されています。

### MUX 付き vs MUXless

ハイブリッド GPU の実装には大きく二系統あります。

#### MUX 付き (mux-equipped, "Advanced Optimus" を含む)

```
                  ┌─────────────┐
                  │ eDP パネル  │
                  └──────┬──────┘
                         │
                  ┌──────┴──────┐
                  │   MUX IC    │ ← BIOS/EC が切り替え
                  └─┬─────────┬─┘
                    │         │
            ┌───────┴───┐ ┌───┴────────┐
            │   iGPU    │ │   dGPU     │
            └───────────┘ └────────────┘
```

- パネルへの出力経路を **物理的にスイッチ** で切り替え可能
- BIOS で "Discrete Graphics Mode" を選ぶと dGPU が直接パネルを駆動
- "Hybrid Mode" を選ぶと iGPU + dGPU 両方が使える
- 高性能ゲーミング/ワークステーションノート (RTX 30/40 系の高グレード機)
  に多い
- Linux でも `prime-select nvidia` 状態で X11 ならば、dGPU が
  パネルを直接駆動する真の "NVIDIA-only" 動作が可能

#### MUXless (大多数のノート)

```
                  ┌─────────────┐
                  │ eDP パネル  │
                  └──────┬──────┘
                         │
                  ┌──────┴──────┐
                  │   iGPU      │  ← パネルは iGPU 直結
                  └──────┬──────┘
                         │ (PCIe 経由)
                  ┌──────┴──────┐
                  │   dGPU      │  ← レンダのみ、出力なし
                  └─────────────┘
```

- パネルが **iGPU に物理配線** されている
- dGPU は **CRTC や connector を持たない**。dmesg で確認すると以下のような
  メッセージが出る:
  ```
  nvidia 0000:01:00.0: [drm] Cannot find any crtc or sizes
  ```
- dGPU は「描画だけ担当する PCIe デバイス」で、結果を iGPU の framebuffer に
  コピーして表示する以外の方法がない
- 大半の Optimus ノート (Dell G3 / G5 / G7、Lenovo Legion 5 系、ASUS TUF、
  HP Pavilion Gaming など) はこちら

**自分のマシンがどちらか**は次のように確認できます。

```sh
# /sys/class/drm/card<N>/status で connector の有無を見る
$ for c in /sys/class/drm/card*/card*-*/status; do echo "$c = $(cat $c)"; done
/sys/class/drm/card1/card1-eDP-1/status = connected      # ← iGPU側
# (NVIDIA 側に *-eDP-* があるか? 通常 MUXless では存在しない)

# dmesg
$ sudo dmesg | grep -i "cannot find any crtc"
[   12.345] nvidia 0000:01:00.0: [drm] Cannot find any crtc or sizes
# ↑ MUXless 確定
```

MUXless の場合、本サイトの「**KWin Wayland 自体は dGPU 上で動かせない**」と
いう三原則の根拠がここにあります。

## PRIME — Linux のオフロード機構

ハイブリッド GPU で **どちらの GPU でレンダリングするか** を切り替える
仕組みを、Linux 界では **PRIME** と総称します。実装は時代とともに発展し、
現在は以下の三つを区別します。

### 1. PRIME render offload (per-app オフロード)

「**アプリ単位で dGPU に描画を肩代わりさせる**」仕組み。最も柔軟で、
普段は iGPU で省電力、重いアプリだけ dGPU、という運用ができます。

NVIDIA proprietary では、以下の環境変数で発動します。

```sh
__NV_PRIME_RENDER_OFFLOAD=1   __GLX_VENDOR_LIBRARY_NAME=nvidia    glxgears
```

- `__NV_PRIME_RENDER_OFFLOAD=1`: NVIDIA libGLX に「このプロセスは
  PRIME offload で動かす」と伝える
- `__GLX_VENDOR_LIBRARY_NAME=nvidia`: GLVND に対し GLX のベンダーとして
  NVIDIA を選ばせる

EGL 経由なら次も:

```sh
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json
```

Vulkan 用には:

```sh
__VK_LAYER_NV_optimus=NVIDIA_only
```

レンダリング結果は dGPU 上で生成され、**iGPU 側にコピーされて scanout** されます。
コピー経路は EGL/GLX 経由で透過的に行われ、アプリは意識しません。

### 2. Reverse PRIME (compositor で iGPU 側 framebuffer に集約)

`prime-select nvidia` モードのときに X11 でやっていたのがこれ。
NVIDIA を主スクリーンとして使い、iGPU が secondary。NVIDIA 上で全部
レンダリング → 結果を iGPU の framebuffer に転送 → iGPU が scanout。

Wayland 環境では compositor 側でこの動作を実装する必要があり、
KWin Wayland は現状 (Plasma 6.6) この役割を完全には担えません。
mutter (GNOME) は試験的に対応中ですが、安定性は微妙。

つまり Wayland では reverse PRIME 相当の **「全部 dGPU で動かす」モードは
事実上利用不可**と思っておくのが安全です。

### 3. On-demand mode (ubuntu の prime-select on-demand)

iGPU を primary、dGPU は idle のまま待機させ、`__NV_PRIME_RENDER_OFFLOAD=1`
が指定されたアプリだけ dGPU に投げる、というモード。Optimus の本来の
想定動作。

```sh
$ sudo prime-select on-demand
$ cat /etc/prime-discrete
on-demand
```

このモードで、アプリ毎に offload を有効化していくのが最も実用的。

## prime-select の正体

Ubuntu 系では `nvidia-prime` パッケージが `/usr/bin/prime-select` を提供。
中身は Python で、

- `/etc/prime-discrete` に `on` / `on-demand` / `off` を書く
- `/lib/modprobe.d/blacklist-nvidia.conf` を書き換える
- `/lib/modprobe.d/nvidia-runtimepm.conf` を書き換える
- `/etc/default/grub` を書き換える (場合による)
- (旧) `/etc/X11/xorg.conf` を生成 (Wayland 時代は無効)
- (旧) `/etc/gdm3/custom.conf` を書き換える (KDE では無関係)

…という処理を、選んだモードに応じて行います。

| モード | /etc/prime-discrete | NVIDIA blacklist | 説明 |
| --- | --- | --- | --- |
| `nvidia` | `on` | 解除 | dGPUを常に有効。X11 では NVIDIA-only運用、Wayland では効果限定 |
| `intel` | `off` | 適用 (NVIDIAをロードしない) | iGPU only、dGPU は省電力 |
| `on-demand` | `on-demand` | 解除 | iGPU primary、アプリ毎に offload 可 |

`prime-select query` の結果はこの `/etc/prime-discrete` の中身を
そのまま返しているだけです。

## 一目で分かる対応表

| 状況 | Optimus type | Display server | PRIME mode | KWin が dGPU で動く? | アプリ単位offload |
| --- | --- | --- | --- | --- | --- |
| MUX付き Discrete BIOS | MUX | X11 / Wayland | nvidia | **Yes** | n/a |
| MUX付き Hybrid BIOS | MUX | X11 | nvidia | Yes (reverse PRIME) | Yes |
| MUX付き Hybrid BIOS | MUX | Wayland | nvidia | 制限あり | Yes |
| MUXless | MUXless | X11 | nvidia | Yes (reverse PRIME) | Yes |
| MUXless | MUXless | **Wayland** | nvidia | **No (CRTC無)** | **Yes** ← 本サイト主題 |
| MUXless | MUXless | Wayland | on-demand | No | Yes |
| MUXless | MUXless | Wayland | intel | No | No (dGPU無効) |

「MUXless × Wayland × NVIDIA Performance Mode」のセルが
**「KWin はiGPUで動かしつつ、アプリ単位で dGPU offload」** という、
本サイトが扱う運用です。

## PRIME render offload の内部動作

PRIME offload を `__NV_PRIME_RENDER_OFFLOAD=1 glxgears` で実行したとき、
内部で何が起きているか。

1. `libGLdispatch.so` (GLVND) が `__GLX_VENDOR_LIBRARY_NAME=nvidia` を読み、
   `libGLX_nvidia.so` をロード
2. NVIDIA の libGLX が `__NV_PRIME_RENDER_OFFLOAD=1` を確認、
   PRIME offload モードで初期化
3. `glXChooseFBConfig` などで dGPU 上の FBConfig を選択
4. レンダリングは dGPU で実行、結果は dGPU の VRAM に
5. SwapBuffers のタイミングで、dGPU 上の framebuffer を **PCIe 経由で
   iGPU 側にコピー**
6. iGPU 側の X11 surface (DRI3) または Wayland surface (dma-buf) に
   その内容を出して scanout

ステップ 5 のコピーは **PCIe バス帯域** がボトルネックになります。
4K 60fps × 4 byte/pixel = 約 2 GB/s ですが、PCIe 3.0 x16 の理論値は
16 GB/s なので余裕。実際 2-3 GB/s 程度の overhead が発生し、純粋な
dGPU-only モード (MUX) と比べると数 % 〜 10% 性能が落ちます。それでも
iGPU rendering よりは桁違いに速いです。

## トラブルになりやすいポイント

- **PRIME offload 時の Vulkan**: Vulkan は GLVND の管轄外。
  `VK_ICD_FILENAMES` や `VK_LOADER_DRIVERS_SELECT` でドライバを指定する
  ことになる。`__VK_LAYER_NV_optimus=NVIDIA_only` は補助的ヒント
- **G-SYNC / VRR**: MUXless では panel が iGPU 直結なので G-SYNC (NVIDIA)
  は使えない。VRR は iGPU の能力に依存
- **H.264/H.265 のハードウェアデコード**: アプリが NVIDIA を選んだ場合は
  NVDEC、iGPU を選んだ場合は VAAPI。アプリ毎に経路が違う
- **Vulkan over Wayland**: NVIDIA の Vulkan ICD は X11 上で安定だが
  Wayland surface への present が成立しないケースがある。Chrome の
  「Wayland is not compatible with Vulkan」警告はこれの派生

---

**前章**: [02 X11 と Wayland の根本的な違い](/lectures/02-x11-vs-wayland/) /
**次章**: [04 NVIDIA ドライバの構造](/lectures/04-nvidia-driver/)
