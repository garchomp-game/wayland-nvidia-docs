---
title: fcitx5 / IME が Xwayland 経路の Chrome で効かない
description: Chrome を --ozone-platform=x11 にした後で日本語入力ができなくなる現象。Wayland text-input 経路が切れたことの副作用と対処
---

`--ozone-platform=x11` に切り替えた直後によく起きる症状。Chrome に
日本語が入力できない、fcitx5 のインジケータが反応しない、という現象です。

## 症状

- Chrome のアドレスバーやテキストフィールドで Ctrl+Space を押しても
  fcitx5 が起動しない
- 直接 IME での確定操作 (Enter / Escape) を試しても英字しか入らない
- Plasma の他のアプリ (Konsole、Dolphin、KWrite、Wayland-native のもの) では
  fcitx5 が普通に効く

## 原因

[Chrome レシピ](/apps/chrome/) で `--ozone-platform=x11` を採用した結果、
Chrome は Xwayland 上で動く X11 client になります。

Wayland-native セッションでは、fcitx5 は **Wayland text-input protocol
(text-input-v3)** で compositor (KWin) と通信し、KWin が各クライアントへ
IME 状態を中継します。この経路では `GTK_IM_MODULE` `QT_IM_MODULE`
`XMODIFIERS` などの環境変数は **不要**で、Plasma セッションには大抵
これらが設定されていません。

```
[fcitx5] ──── Wayland text-input protocol ────── [KWin] ─── [Wayland app]
                                                              (Konsole, etc.)
```

Chrome を Xwayland 経由に変えると、この経路が使えません。X11 client は
**XIM (X Input Method) または DBus 経由の IM** に頼ります。これらは
環境変数で起動時に決まり、未設定だと "no IME" として動作します:

```
[fcitx5 XIM/DBus frontend] ─── XMODIFIERS / GTK_IM_MODULE 経由 ─── [X11 app]
                                                                    (Chrome on X11)
                                       ↑
                                      未設定だと接続しない
```

`fcitx5-diagnose` で確認すると:

```
**XMODIFIERS が設定されていません**
**お使いのディストリビューションが用意しているツールで環境変数 XMODIFIERS に
'@im=fcitx' を設定するか、直接 ~/.xprofile に書き加えてください**

Group [x11::0] has 0 InputContext(s)   ← X11 client が一つも繋がっていない
```

「X11 グループに input context が 0 個」というのが決定的な証拠。

## 修正

### 即時修正 (wrapper script に env を追加)

`~/scripts/chrome-dgpu` の env ブロックに 3 つ追加:

```sh
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  GTK_IM_MODULE=fcitx \
  QT_IM_MODULE=fcitx \
  XMODIFIERS=@im=fcitx \
  /usr/bin/google-chrome-stable \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

Chrome を完全終了して、wrapper 経由で再起動するだけ。

### セッション全体で有効にする (推奨)

KDE Plasma は `~/.config/plasma-workspace/env/*.sh` をセッション起動時に
読み込みます。ここに置けば全アプリに適用されます:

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

ログアウト → 再ログインで反映。

これで Chrome に限らず Steam、Discord、Electron 系、AppImage 等、すべての
Xwayland クライアントで fcitx5 が使えるようになります。

### Wayland-native アプリへの副作用

`GTK_IM_MODULE=fcitx` をセットしても、Wayland-native アプリ (Konsole、
Wayland 起動の GTK4 アプリ等) には実質影響しません。

- GTK4 は Wayland 上では text-input protocol を優先的に使う
- Qt6 も Wayland 上では `QtWaylandClient::QWaylandInputContext` を選ぶ
- env vars は **fallback として** 機能するだけ

つまり「Wayland app では Wayland 経路、X11 app では env vars 経路」と
両方に対応する fcitx5 のキャパシティを最大限活かす形になります。

## 検証

### env vars が伝わっているか

Chrome 起動後、fcitx5 から確認:

```sh
fcitx5-diagnose 2>&1 | grep -A 1 "x11::0"
```

期待:

```
Group [x11::0] has 1 InputContext(s)
  IC [...] program:google-chrome-stable frontend:dbus cap:... focus:0
```

`frontend:dbus` が出ていれば DBus 経由 (XIM より新しく統合度が高い)、
`frontend:xim` なら従来の XIM 経路。どちらも IME としては機能します。

### 実際に IME で日本語を打ってみる

Chrome のアドレスバーや検索フィールドで `Ctrl+Space` (もしくは
fcitx5 の切替キー) → fcitx5 のインジケータが現れて入力モードに切替、
変換できれば成功。

### 他のアプリへの影響確認

セッション全体に env を入れた場合、Konsole / Kate などの Wayland-native
アプリでも IME が引き続き動くか確認。動かなくなったら何かの相互作用が
あるので、wrapper レベルだけに戻して様子見。

## 関連する補助フラグ

### `--gtk-version=4`

Chrome は内部 GTK 統合を持ち、ファイルピッカーなどに使われます。新しい
GTK で fcitx5 統合を強制したい場合:

```
--gtk-version=4
```

### `--enable-features=WaylandIme` (Wayland ozone 用)

これは `--ozone-platform=wayland` を使う時のためのフラグで、Xwayland
経路には効きません。NVIDIA driver の dma-buf 問題が解消したら、
これと組み合わせて Wayland ozone に戻す検討材料。

### 他の IME (mozc / Anthy / SKK / IBus)

XMODIFIERS の値が変わるだけ:

| IME | XMODIFIERS | GTK_IM_MODULE / QT_IM_MODULE |
| --- | --- | --- |
| fcitx (4 or 5) | `@im=fcitx` | `fcitx` |
| ibus | `@im=ibus` | `ibus` |
| uim | `@im=uim` | `uim` |
| 自前 XIM サーバ | `@im=local` | (空 or 各 IM 専用) |

## トラブルがそれでも続く場合

### fcitx5 自体が動いていない

```sh
pgrep -af fcitx5
# 何も出なければ fcitx5 が起動していない
```

KDE 設定 → 自動起動 で fcitx5 を追加するか、コマンドラインで:

```sh
fcitx5 -d &
```

### fcitx5 の DBus frontend が無効

`fcitx5-configtool` 起動 → アドオン → "DBus frontend" にチェック → 適用。

### XIM サーバーが立っていない

```sh
fcitx5-configtool   # アドオン → "XIM frontend" を有効化
```

XIM サーバーが立つと `~/.fcitx5/socket-:0` のようなファイルが作られる。

### LANG / LC_CTYPE が UTF-8 でない

```sh
locale | head -3
# LANG=ja_JP.UTF-8 もしくは UTF-8 系であること
```

## まとめ

`--ozone-platform=x11` に切り替えると、Wayland text-input 経路から外れて
X11 IM 経路に変わるため、`GTK_IM_MODULE` / `QT_IM_MODULE` / `XMODIFIERS` の
3 点セットが必要になります。

- 即時対応: wrapper script に env を追加
- 恒久対応: `~/.config/plasma-workspace/env/fcitx5.sh` でセッション全体に適用

検証は `fcitx5-diagnose | grep "x11::0"` で input context が増えていることを
確認するのが最短。

---

**前**: [既知の問題リスト](/troubleshooting/known-issues/) /
**ホーム**: [Wayland × NVIDIA 完全攻略](/)
