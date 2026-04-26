---
title: "講義 07: KWin Wayland コンポジタの内部"
description: KWin Wayland が DRM デバイスをどう選び、どこでレンダリングし、どこで scanout するか
---

最終章では、Plasma 6 の compositor である **KWin Wayland** が起動時に
何をしているかを追います。`KWIN_DRM_DEVICES` 環境変数の意味、なぜ
MUXless ノートで dGPU を primary にできないか、すべてここに繋がります。

## KWin Wayland の起動シーケンス

SDDM が `kwin_wayland` を起動するときのコマンドライン:

```
/etc/sddm.conf.d/10-wayland.conf:
[Wayland]
CompositorCommand=kwin_wayland --drm --no-lockscreen --no-global-shortcuts --locale1
```

`--drm` フラグが、KWin に **DRM/KMS バックエンド** を使うよう指示します。
他の選択肢は `--virtual` (テスト用), `--xwayland` (X11 統合) など。

起動シーケンス:

```
1. KWin プロセス起動
2. PlatformDRMBackend を生成
3. udev で /dev/dri/card* を列挙
4. 各 card のうち boot_vga=1 のものを primary GPU として選択
5. 各 card に対して drmModeSetMaster() で DRM master 取得を試行
6. modes / connectors / encoders を取得
7. EGL display を GBM platform で作成
8. RenderBackend を初期化
9. Wayland プロトコル listen 開始
10. DRM master を保持したまま compositing ループ開始
```

Step 4 の **boot_vga=1 を選ぶ** ロジックがクリティカル。MUXless ノートでは
boot_vga=1 は iGPU 一択。

## DRM デバイスの優先度

KWin の内部実装 (`src/backends/drm/drm_backend.cpp` 系) では、

1. 環境変数 `KWIN_DRM_DEVICES=<path1>:<path2>` があれば、それを順に試す
2. なければ udev で列挙し、boot_vga が立っているものを primary
3. 残りを secondary として擬似的にハンドリング (KWin 6 では不完全)

`KWIN_DRM_DEVICES` で dGPU だけを指定するとどうなるか:

```sh
KWIN_DRM_DEVICES=/dev/dri/by-path/pci-0000:01:00.0-card kwin_wayland --drm
```

→ NVIDIA card2 を primary にしようとする → connector が無いので panel が
取得できず → KWin は出力を確立できず即終了 or 黒画面。

これが MUXless × Wayland で `KWIN_DRM_DEVICES` で「全部 dGPU」が動かない
理由です。

## レンダリング backend

KWin 6.x はレンダリング backend を選択できます (`kwinrc` で設定)。

| Backend | 説明 |
| --- | --- |
| `OpenGL` | EGL on GBM, OpenGL ES 3.x で compositing。デフォルト |
| `Vulkan` | Vulkan で compositing。実験段階、NVIDIA Wayland で苦戦 |
| `QPainter` | software rendering。fallback |

選択は `kwinrc` の `[Compositing] Backend=` で指定。本サイトの環境は OpenGL。

```sh
$ qdbus6 org.kde.KWin /KWin supportInformation | grep -i "Compositing"
Compositing Type: OpenGL
OpenGL platform interface: EGL
```

## マルチGPU 対応の現状

KWin 6 のマルチGPU サポートは、

- **primary GPU で compositing**, output は primary GPU 上に拘束
- secondary GPU 上の output (例: USB ドック経由のディスプレイ) も扱えるが、
  primary 上の framebuffer に集約してから secondary に転送
- **primary GPU の選択** は boot_vga 依存、env で上書き可能だが現実的でない

つまり「KWin compositing そのものを iGPU から dGPU に移す」のは現状不可。

`mutter` (GNOME) は近いことを `mutter-device-preferred-primary` udev タグで
実現しようとしているが、KWin はこのタグを認識しません。KDE 側で
[bug 469872](https://bugs.kde.org/show_bug.cgi?id=469872) など議論あるが
未着地。

## クライアントとのバッファ取り扱い

クライアント (たとえば Chrome) が wl_surface に dma-buf を attach すると、
KWin はこう処理します。

```
1. ZwpLinuxDmabufV1::create_immed で dma-buf 受信
2. EGL_LINUX_DMA_BUF_EXT で EGLImage を作成
3. EGLImage を OpenGL texture として binds
4. compositor シーンで texture を draw
5. EGL_KHR_partial_update / Damage で差分のみ更新
6. atomic KMS API でフリップ
7. VBlank で page flip 完了
```

ステップ 2 で dma-buf import が失敗すると、KWin はその surface を
描画できない。Mesa-Mesa 間ではほぼ起きないが、Mesa-NVIDIA 間で起きる
ことがある (講義 06 を参照)。

KWin は import 失敗時に "failed to import dmabuf" のログを残し、
クライアントから次の commit を待ちます。クライアント側 (たとえば
Chrome) は描画結果が表示されないため context lost と判断し、再起動。

## 環境変数で挙動を変える

KWin が認識する有用な環境変数:

| 環境変数 | 効果 |
| --- | --- |
| `KWIN_DRM_DEVICES=/dev/dri/cardN:/dev/dri/cardM` | DRM デバイスの優先順 |
| `KWIN_DRM_USE_MODIFIERS=0` | format modifier を使わず linear のみ |
| `KWIN_DRM_NO_AMS=1` | atomic mode setting を無効化 |
| `KWIN_FORCE_SOFTWARE_RENDERING=1` | QPainter backend に強制 |
| `KWIN_USE_LEGACY_FENCING=1` | implicit sync に戻す |
| `KWIN_DRM_NO_DMABUF_FEEDBACK=1` | dmabuf feedback プロトコルを無効化 |
| `WAYLAND_DEBUG=1` | プロトコルログ全部出力 |

うまく動かない時の切り分けに `KWIN_DRM_USE_MODIFIERS=0` と
`KWIN_USE_LEGACY_FENCING=1` を試すのは有効。

## SDDM 経由の env 渡し方

セッション全体で env を渡したい場合 (KWin に届かせたい場合):

```ini
# /etc/sddm.conf.d/15-kwin-env.conf
[General]
GreeterEnvironment=QT_WAYLAND_SHELL_INTEGRATION=layer-shell,KWIN_DRM_USE_MODIFIERS=0
```

`GreeterEnvironment` は SDDM greeter (ログイン画面) と、その後の
ユーザーセッションの両方に渡されます。

ユーザーセッションのみに対しては:

```sh
# ~/.config/plasma-workspace/env/00-kwin-debug.sh
#!/bin/sh
export KWIN_DRM_USE_MODIFIERS=0
```

```sh
chmod +x ~/.config/plasma-workspace/env/00-kwin-debug.sh
```

## DRM master の保持と TTY 切り替え

KWin Wayland は起動中に DRM master を握り続けます。Ctrl+Alt+F3 で TTY に
切り替えるとき、内部で `drmDropMaster()` が呼ばれ、TTY が DRM master を
取り戻します。戻ってきたら `drmSetMaster()` で再取得。

NVIDIA proprietary はこの遷移が時々おかしくなり、戻ってきたときに画面が
壊れる、という不具合が報告されています (driver version 依存)。

## デバッグ手順

KWin の挙動を解析する基本コマンド:

```sh
# サポート情報 (compositor の状態)
qdbus6 org.kde.KWin /KWin supportInformation > /tmp/kwin-support.txt

# 起動中の DRM master 情報
sudo cat /sys/kernel/debug/dri/0/clients
sudo cat /sys/kernel/debug/dri/1/clients

# udev 観察
udevadm monitor --kernel --subsystem-match=drm

# KWin デバッグログ (再起動が必要)
QT_LOGGING_RULES="kwin_*=true"   kwin_wayland --drm

# WAYLAND_DEBUG (重い)
WAYLAND_DEBUG=1   kwin_wayland --drm 2>&1 | grep -i dmabuf
```

## まとめ

- KWin Wayland は起動時に boot_vga=1 の DRM デバイスを primary として確保
- MUXless ノートでは iGPU が boot_vga なので、KWin は iGPU で動く以外の
  選択肢を持たない
- マルチGPU 対応は限定的、「全部 dGPU」モードは現状サポート外
- アプリは EGL on Wayland で dma-buf を渡し、KWin が import する。
  ベンダー間の modifier 互換性が動作の可否を決める

---

**前章**: [06 EGL / GBM / dma-buf](/lectures/06-egl-gbm-dmabuf/) /
**講義シリーズ完**

これで Wayland × NVIDIA を巡る基礎理論は一周しました。
ここから先は実践編 ([Practical](/practical/diagnosis/)) と
アプリ別ガイド ([Apps](/apps/chrome/))、トラブル時の指針
([Troubleshooting](/troubleshooting/black-screen-recovery/)) に進みます。
