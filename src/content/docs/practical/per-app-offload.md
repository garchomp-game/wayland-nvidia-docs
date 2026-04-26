---
title: per-app offload セットアップ
description: アプリ単位で NVIDIA dGPU を使うための、wrapper script + .desktop オーバーライドの体系的な手順
---

「アプリ A は dGPU、アプリ B は iGPU」を任意に切り替える、というのが
per-app offload の運用形態。テンプレ化して何度でも安全に繰り返せるように
するのが本ページの目的です。

## 全体像

```
~/.local/share/applications/<app>.desktop   ← Plasmaのアプリメニューが見る .desktop
        │
        │ Exec= が指す
        ▼
~/scripts/<app>-dgpu                        ← wrapper script
        │
        │ env vars を設定して exec
        ▼
/usr/bin/<app>                              ← 本体バイナリ
```

ここでのポイントは、

- **system .desktop は触らない** (apt update で上書きされるため)
- **ユーザーレベル .desktop で上書き** (XDG 仕様で user の方が優先)
- **wrapper script に env vars を集約**、後から修正が容易

## オフロード環境変数のテンプレ

すべてのアプリで使える基本セット:

```sh
__NV_PRIME_RENDER_OFFLOAD=1
__GLX_VENDOR_LIBRARY_NAME=nvidia
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json
__VK_LAYER_NV_optimus=NVIDIA_only
```

それぞれの意味は [GLVND の章](/lectures/05-glvnd/) で詳しく説明しています。

## wrapper script のテンプレ

`~/scripts/<app>-dgpu` を作る最小テンプレ:

```sh
#!/usr/bin/env bash
# <app>-dgpu — launch <app> via NVIDIA PRIME render offload
set -euo pipefail

BIN=${BIN:-/usr/bin/<app>}
[ -x "$BIN" ] || { echo "$BIN not executable" >&2; exit 127; }

exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  "$BIN" "$@"
```

実行可能にする:

```sh
chmod +x ~/scripts/<app>-dgpu
```

### なぜ wrapper script を挟むか

env vars は `.desktop` の `Exec=` 行に直接書くこともできます:

```ini
Exec=env __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia /usr/bin/myapp %U
```

しかし wrapper script を介する利点は、

- **env vars を一箇所で管理**できる (複数 .desktop で共通化)
- **ターミナルからも同じ wrapper で起動**できる (検証時に便利)
- **アプリ固有のフラグ追加**が wrapper 内で可能 (chrome の `--ozone-platform=x11` 等)
- **試行錯誤の単位**が wrapper になり、git で履歴管理しやすい

## .desktop オーバーライドの作り方

### 1. system の .desktop を確認

```sh
ls /usr/share/applications/ | grep -i <app-name>
cat /usr/share/applications/<app>.desktop | grep ^Exec=
```

たとえば Chrome なら:

```sh
$ cat /usr/share/applications/google-chrome.desktop | grep ^Exec=
Exec=/usr/bin/google-chrome-stable %U
Exec=/usr/bin/google-chrome-stable
Exec=/usr/bin/google-chrome-stable --incognito
```

`Exec=` 行が複数あることが多い (メイン + Actions)。

### 2. user override にコピーして書き換える

```sh
TS=$(date +%s)

# バックアップ
cp /usr/share/applications/<app>.desktop ~/configs/.bak/<app>.desktop.system.${TS}

# system → user override に複製、Exec= を書き換え
sed -E 's|^Exec=/usr/bin/<app>\b|Exec=/home/<user>/scripts/<app>-dgpu|g' \
  /usr/share/applications/<app>.desktop \
  > ~/.local/share/applications/<app>.desktop
```

`\b` で単語境界を指定し、`<app>-foo` のようなサブパスを誤マッチしないようにする。
`%U` `%F` `%u` `%f` などのプレースホルダはそのまま残ります。

### 3. KDE のキャッシュ更新

ほとんどの場合自動で反映されますが、即座に見たい場合:

```sh
update-desktop-database ~/.local/share/applications/
kbuildsycoca6           # Plasma 6 のサービスキャッシュ更新
```

### 4. 確認

```sh
grep ^Exec= ~/.local/share/applications/<app>.desktop
```

すべての `Exec=` が wrapper を指していること。

## XDG 仕様の優先順位

`~/.local/share/applications/foo.desktop` と
`/usr/share/applications/foo.desktop` の両方が存在する場合、
**ユーザーレベル (~/.local/share/) が優先** されます。

`$XDG_DATA_DIRS` を辿る順:

```
~/.local/share/applications/      ← ユーザー
/usr/local/share/applications/    ← /usr/local
/usr/share/applications/          ← システム
/var/lib/snapd/desktop/applications/  ← snap
```

同じ `<filename>.desktop` が複数あれば最初に見つかったものが使われる。
これは Snap や Flatpak で配布されたアプリにも有効。

## 検証フロー

各 wrapper を作ったら、必ず数値で動作確認します。

### 1. 基本起動確認

```sh
~/scripts/<app>-dgpu --help    # アプリが起動できることを確認
```

### 2. dGPU が動くか確認

```sh
DURATION=10 ~/scripts/gpu_probe.sh -- ~/scripts/<app>-dgpu
```

`gpu_probe.sh` の詳細は [tools/gpu_probe.sh](/tools/gpu-probe/) 参照。
期待:

```
=== gpu_probe.sh: ~/scripts/<app>-dgpu ===
duration: 10s   thresholds: power>6W util>5%

--- max power / util across window ---
max_power: 18.50 W
max_util:  35 %
VERDICT: dGPU USED
```

### 3. ロードされたライブラリ確認

```sh
~/scripts/<app>-dgpu &
sleep 3
APPPID=$(pgrep -f -- "<app>" | head -1)
grep -oE "/[^ ]*lib(GLX|EGL|nvidia)[^ ]*\.so[^ ]*" /proc/$APPPID/maps | sort -u
kill $APPPID
```

`libGLX_nvidia.so.580.142` などが見えれば NVIDIA path が使われている。

### 4. nvidia-smi に process が出るか

アプリ実行中に:

```sh
nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader
# または
nvidia-smi    # メイン出力の Processes セクション
```

## 結果ログの管理

`~/configs/dgpu-apps.md` のような Markdown 表で、各アプリの状態を append-only で
記録すると未来の自分に親切です。

```md
| date | app | launcher | status | evidence | notes |
| --- | --- | --- | --- | --- | --- |
| 2026-04-26 | Google Chrome | ~/scripts/chrome-dgpu | OK | 21W/42% | --ozone-platform=x11 必須 |
| 2026-04-27 | Steam | ~/scripts/steam-dgpu | OK | 35W/65% | gamemoderun 併用 |
```

`~/configs/` を git 管理にしておくと、変更履歴も残せます。

## トラブルシューティングの典型パターン

| 症状 | 原因の可能性 | 確認 |
| --- | --- | --- |
| アプリが起動しない | wrapper script に実行権限なし | `ls -la ~/scripts/` |
| Plasma メニューから .desktop の編集が反映されない | キャッシュ未更新 | `kbuildsycoca6` |
| `gpu_probe` で IDLE 判定 | env vars が child に届いていない | `/proc/<pid>/environ` を確認 |
| GL_RENDERER が Mesa のまま | GLVND が NVIDIA を選ばない | `__GLX_VENDOR_LIBRARY_NAME=nvidia` 確認 |
| GPU process がクラッシュする | dma-buf interop の問題 | [trouble-dmabuf](/troubleshooting/dma-buf-failure/) |

詳細は [Troubleshooting](/troubleshooting/black-screen-recovery/) 参照。

## まとめ

per-app offload の手順は機械的に以下の繰り返し:

1. wrapper script `~/scripts/<app>-dgpu` を作る
2. system .desktop を `~/configs/.bak/` にバックアップ
3. user .desktop を `~/.local/share/applications/<app>.desktop` に書く
4. `~/scripts/gpu_probe.sh` で動作確認
5. 結果を `~/configs/dgpu-apps.md` に記録
6. `git commit` で履歴に残す

このループを各アプリに適用していけば、システム全体に手を入れずに
体系的な dGPU 活用環境が組み上がります。

---

**前**: [prime-select の正体](/practical/prime-select/) /
**次**: [.desktop オーバーライドの詳細](/practical/desktop-overrides/)
