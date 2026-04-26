---
title: .desktop オーバーライドの詳細
description: Desktop Entry Specification の文法、Exec/Actions/MIME、Plasma の解釈、apt update での衝突回避
---

`.desktop` ファイルは XDG Desktop Entry Specification に従う INI 形式の
設定ファイル。per-app offload の入口になるので、文法と Plasma の解釈ルールを
押さえておきます。

## ファイルの基本構造

```ini
[Desktop Entry]
Type=Application
Version=1.0
Name=Google Chrome
GenericName=Web Browser
Comment=Access the Internet
Exec=/usr/bin/google-chrome-stable %U
Icon=google-chrome
Terminal=false
Categories=Network;WebBrowser;
MimeType=application/pdf;text/html;x-scheme-handler/http;
Actions=new-window;new-private-window;

[Desktop Action new-window]
Name=New Window
Exec=/usr/bin/google-chrome-stable

[Desktop Action new-private-window]
Name=New Incognito Window
Exec=/usr/bin/google-chrome-stable --incognito
```

セクションは `[セクション名]` で始まり、メインは `[Desktop Entry]`。
追加の右クリックメニュー項目は `[Desktop Action <id>]` セクションとして
定義し、`Actions=` で参照。

## Exec= フィールドの仕様

### プレースホルダ

| 文字 | 展開内容 |
| --- | --- |
| `%f` | 単一のローカルファイルパス |
| `%F` | 複数のローカルファイルパス |
| `%u` | 単一の URL (ローカルなら file://) |
| `%U` | 複数の URL |
| `%i` | `--icon <Icon>` (Icon フィールドの値が展開される) |
| `%c` | アプリの翻訳された名前 |
| `%k` | この .desktop ファイル自身のパス |

ブラウザは `%U` を使うのが一般的 (URL を引数で受け取る)。

### 引用符と引数

`Exec=` の値は **shell 風だが本物の shell ではない**。

- 空白で区切ると引数
- ダブルクォートでまとめられる: `Exec=app "long arg with spaces"`
- バックスラッシュで `"` などをエスケープ
- shell の展開 (`$VAR`, `*`, `~` 等) **は行われない**

`env VAR=val app` のような shell 形式が動くのは、`env` が単なる
バイナリ呼び出しになるから。`bash -c '...'` を書きたい場合は引用符を駆使する
必要があるが、そうなるくらいなら **wrapper script に逃がすのが正解**。

## ユーザーレベルオーバーライドの仕組み

XDG 仕様では `XDG_DATA_HOME` (デフォルト `~/.local/share`) と
`XDG_DATA_DIRS` (デフォルト `/usr/local/share:/usr/share`) を
**この順** に検索し、同じファイル名の `.desktop` が複数あれば最初に
見つかったものが採用されます。

```
$XDG_DATA_HOME/applications/foo.desktop      ← 最優先 (~/.local/share)
$XDG_DATA_DIRS[0]/applications/foo.desktop   ← 次 (/usr/local/share)
$XDG_DATA_DIRS[1]/applications/foo.desktop   ← 最後 (/usr/share)
```

つまり同じファイル名で `~/.local/share/applications/` に置けば上書きできる。

### 部分的に上書きする方法

XDG 1.5 以降では `[Desktop Entry]` セクションのフィールドを **per-key 上書き**
する仕組みは無く、ファイル単位の置き換えになります。

そのため:

- system のファイルをまるまるコピー
- 必要な `Exec=` 行だけ書き換え

という運用が現実的。Locale 表示名 (`Name[ja]=` など) や Icon、Categories は
そのまま残ります。

## sed で書き換える定形

```sh
TS=$(date +%s)

# バックアップ
mkdir -p ~/configs/.bak
cp /usr/share/applications/<app>.desktop \
   ~/configs/.bak/<app>.desktop.system.${TS}

# Exec= だけを wrapper に差し替え
sed -E 's|^Exec=/usr/bin/<app-bin>\b|Exec='"$HOME"'/scripts/<app>-dgpu|g' \
  /usr/share/applications/<app>.desktop \
  > ~/.local/share/applications/<app>.desktop
```

`\b` は単語境界。`/usr/bin/google-chrome` と `/usr/bin/google-chrome-stable`
を別物として扱いたい場合に効きます。

## Actions の扱い

`[Desktop Action ...]` セクション内の `Exec=` も、メインと同じ規則で
書き換える必要があります。

```sh
# 全 Exec 行を一律に書き換える例 (chromium 系)
sed -E 's|^Exec=/usr/bin/google-chrome-stable\b|Exec='"$HOME"'/scripts/chrome-dgpu|g' \
  /usr/share/applications/google-chrome.desktop \
  > ~/.local/share/applications/google-chrome.desktop
```

これで `[Desktop Entry] Exec=`, `[Desktop Action new-window] Exec=`,
`[Desktop Action new-private-window] Exec=` がすべて wrapper を指すようになる。

## MIME タイプとデフォルトブラウザ

ブラウザを wrapper に差し替えても、MIME のデフォルトハンドラには影響しません。
デフォルトブラウザの設定は別仕組み (`xdg-mime`) で:

```sh
# 確認
xdg-mime query default x-scheme-handler/https
xdg-mime query default text/html

# 変更
xdg-mime default google-chrome.desktop x-scheme-handler/http
xdg-mime default google-chrome.desktop x-scheme-handler/https
xdg-mime default google-chrome.desktop text/html
```

`google-chrome.desktop` のようにファイル名で指定。XDG ロジックが user/system
の優先順位を解決して、ユーザーレベルオーバーライドにヒットします。

## apt update で .desktop が変わったら

system 側の `.desktop` が新しいフィールド (新しい Action 追加など) を持つように
更新されたら、user override も追従させる必要があります。

```sh
# system 側を再確認
diff /usr/share/applications/<app>.desktop ~/configs/.bak/<app>.desktop.system.<old-epoch>

# 新しい system file をベースに改めて override 生成
TS=$(date +%s)
cp /usr/share/applications/<app>.desktop ~/configs/.bak/<app>.desktop.system.${TS}
sed -E 's|^Exec=/usr/bin/<app-bin>\b|Exec='"$HOME"'/scripts/<app>-dgpu|g' \
  /usr/share/applications/<app>.desktop \
  > ~/.local/share/applications/<app>.desktop
```

apt の post-install フックでこれを自動化することも可能ですが、本サイトでは
**手動メンテ + git で履歴管理** を推奨します (apt の挙動に依存しない方が頑健)。

## Plasma 6 のキャッシュ

KDE は `.desktop` のメタ情報をキャッシュしています。手動更新したら
キャッシュも更新するのが安全:

```sh
update-desktop-database ~/.local/share/applications/
kbuildsycoca6
```

通常は両方とも数秒以内に終わる軽量処理。

ファイルマネージャやアプリ起動メニューを開き直すと反映が早いです。

## Snap / Flatpak アプリの override

Snap や Flatpak でインストールされたアプリは、独自の `.desktop` を
`/var/lib/snapd/desktop/applications/` や `~/.local/share/flatpak/exports/share/applications/`
に置きます。

これらは元のアプリ起動を `/snap/bin/<app>` や `flatpak run ...` に変換しているので、
wrapper を作る場合も Snap/Flatpak の起動コマンドを尊重する必要があります:

```sh
# Snap版アプリの wrapper例
#!/usr/bin/env bash
exec env __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia \
  /snap/bin/<app> "$@"
```

ただし Snap の confinement (sandbox) で env vars がフィルタされる可能性が
あります。`/snap/<app>/current/snap/snapcraft.yaml` の plug 設定を確認、
場合によっては `--devmode` snap や classic snap を使う必要があります。

## .desktop の検証

書いた .desktop が文法エラーを持っていないかチェック:

```sh
desktop-file-validate ~/.local/share/applications/<app>.desktop
```

警告は無視できる場合もありますが、`Error:` の行は要修正。

```sh
# 例
$ desktop-file-validate ~/.local/share/applications/google-chrome.desktop
~/.local/share/applications/google-chrome.desktop: warning: key "Version" in group "Desktop Entry" is deprecated
```

`Version` の警告などは無視可。

## まとめ

`.desktop` の override パターンは:

1. system file を `~/configs/.bak/` にバックアップ
2. `sed -E` で `Exec=` 行を wrapper に書き換えつつ user override 生成
3. `kbuildsycoca6` で Plasma キャッシュ更新
4. `desktop-file-validate` で文法チェック
5. アプリメニューから起動して動作確認
6. `~/scripts/gpu_probe.sh` で dGPU が動いているか検証
7. `git commit` で履歴に残す

この機械的な手順を各アプリに適用していけば、システム全体に手を入れずに
体系的な per-app offload 環境が組み上がります。

---

**前**: [per-app offload セットアップ](/practical/per-app-offload/) /
**次**: [Tools - gpu_probe.sh](/tools/gpu-probe/)
