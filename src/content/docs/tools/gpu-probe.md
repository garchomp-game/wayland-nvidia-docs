---
title: gpu_probe.sh — power-draw based dGPU activity detection
description: アプリ起動中の nvidia-smi をサンプリングして「dGPU が本当に動いたか」を機械可読に判定する bash スクリプト
---

per-app offload を試した時、「dGPU で動いている気がする」を**数値で
裏取り**するためのスクリプト。アプリを起動 → nvidia-smi をサンプリング
→ 電力/利用率の閾値で判定、を一発で行います。

## スクリプト本体

`~/scripts/gpu_probe.sh`:

```sh
#!/usr/bin/env bash
# gpu_probe.sh — monitor nvidia-smi while running an arbitrary command and
# report whether the dGPU was actually used.
#
# Usage:
#   gpu_probe.sh [-d SECONDS] [-q] -- <cmd> [args...]
#
# Exit code:
#   0 = dGPU activity detected (power > 6 W OR util > 5%)
#   1 = dGPU stayed idle
#   2 = usage error / nvidia-smi missing
#
# Env overrides:
#   DURATION=N         sample window in seconds (default 8)
#   POWER_THRESHOLD=W  watts above idle to count as active (default 6)
#   UTIL_THRESHOLD=P   gpu util % to count as active (default 5)
#   QUIET=1            suppress per-app output, only print verdict

set -uo pipefail

DURATION=${DURATION:-8}
POWER_THRESHOLD=${POWER_THRESHOLD:-6}
UTIL_THRESHOLD=${UTIL_THRESHOLD:-5}
QUIET=${QUIET:-0}

while [ $# -gt 0 ]; do
  case "$1" in
    -d) DURATION=$2; shift 2 ;;
    -q) QUIET=1; shift ;;
    --) shift; break ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) break ;;
  esac
done

[ $# -gt 0 ] || { echo "usage: $0 [-d SECONDS] [-q] -- <cmd>" >&2; exit 2; }
command -v nvidia-smi >/dev/null 2>&1 || { echo "nvidia-smi not found" >&2; exit 2; }

LOG=$(mktemp -t gpu_probe_log.XXXXXX)
PROCS=$(mktemp -t gpu_probe_procs.XXXXXX)
trap 'rm -f "$LOG" "$PROCS"' EXIT

# 500ms 間隔でサンプリング
( nvidia-smi --query-gpu=timestamp,power.draw,utilization.gpu,pstate \
    --format=csv,noheader -lms 500 >"$LOG" ) &
SMI_PID=$!

"$@" >/dev/null 2>&1 &
APP_PID=$!

sleep "$DURATION"

nvidia-smi --query-compute-apps=pid,process_name,used_memory \
  --format=csv,noheader >"$PROCS" 2>/dev/null || true

kill "$SMI_PID" 2>/dev/null || true
kill "$APP_PID" 2>/dev/null
for _ in 1 2 3 4 5; do kill -0 "$APP_PID" 2>/dev/null || break; sleep 0.3; done
kill -9 "$APP_PID" 2>/dev/null || true

read -r MAX_POWER MAX_UTIL <<<"$(awk -F',' '
  BEGIN { mp=0; mu=0 }
  {
    gsub(/^ +| +$/, "", $2); gsub(" W", "", $2);
    gsub(/^ +| +$/, "", $3); gsub(" %", "", $3);
    p=$2+0; u=$3+0;
    if (p>mp) mp=p;
    if (u>mu) mu=u;
  }
  END { printf "%.2f %d", mp, mu }
' "$LOG")"

VERDICT=1
if awk -v p="$MAX_POWER" -v u="$MAX_UTIL" -v pt="$POWER_THRESHOLD" -v ut="$UTIL_THRESHOLD" \
  'BEGIN { exit !(p > pt || u > ut) }'; then
  VERDICT=0
fi

if [ "$QUIET" -ne 1 ]; then
  echo "=== gpu_probe.sh: $* ==="
  echo "duration: ${DURATION}s   thresholds: power>${POWER_THRESHOLD}W util>${UTIL_THRESHOLD}%"
  echo
  echo "--- compute apps seen by nvidia-smi (snapshot at end of window) ---"
  if [ -s "$PROCS" ]; then cat "$PROCS"; else echo "(none)"; fi
  echo
  echo "--- max power / util across window ---"
  printf "max_power: %s W\nmax_util:  %s %%\n" "$MAX_POWER" "$MAX_UTIL"
fi

[ "$VERDICT" -eq 0 ] && echo "VERDICT: dGPU USED" || echo "VERDICT: dGPU IDLE"
exit "$VERDICT"
```

実行可能化:

```sh
chmod +x ~/scripts/gpu_probe.sh
```

## 基本的な使い方

```sh
# シンプルに任意コマンドの GPU 活動を計測
~/scripts/gpu_probe.sh -- glxgears

# 期間を 15 秒に
~/scripts/gpu_probe.sh -d 15 -- ~/scripts/chrome-dgpu --new-window chrome://gpu

# 静かに (verdictだけ)
~/scripts/gpu_probe.sh -q -- vkcube
```

## 出力の読み方

```
=== gpu_probe.sh: ~/scripts/chrome-dgpu --new-window chrome://gpu ===
duration: 15s   thresholds: power>6W util>5%

--- compute apps seen by nvidia-smi (snapshot at end of window) ---
(none)

--- max power / util across window ---
max_power: 21.61 W
max_util:  42 %
VERDICT: dGPU USED
```

各セクションの解釈:

- **compute apps**: `--query-compute-apps` で見える process。CUDA を
  使うアプリは出るが、純粋な GL アプリ (Chrome のような) は出ないことが
  多い。「(none)」だからといって失敗ではない
- **max power**: アイドル (~2W, P8) を超えて、6W以上に上がっていれば
  dGPU が起きている証拠
- **max util**: utilization.gpu が 5% 以上ならレンダリングしている
- **VERDICT**: power または util が閾値超えで `dGPU USED`、両方とも
  下回るなら `dGPU IDLE`

## 閾値の選び方

デフォルトの `power > 6W or util > 5%` は経験則：

- アイドル: 2-3 W, 0%, P8
- 軽い 2D 描画 (フォント, アニメーション): 8-15 W, 1-10%, P3-P0
- WebGL 程度: 15-25 W, 20-50%
- ゲーム / Blender Cycles: 50-80 W, 80-100%

「動いた感」を確実に拾うなら:

```sh
POWER_THRESHOLD=10 ~/scripts/gpu_probe.sh -- ~/scripts/<app>-dgpu
```

逆に「ほんのちょっとでも動いたら検出」なら:

```sh
POWER_THRESHOLD=3 UTIL_THRESHOLD=1 ~/scripts/gpu_probe.sh -- ~/scripts/<app>-dgpu
```

## アプリが終了しないとき

アプリが exit せずデーモンとして居続けるタイプ (Chrome、IDE 等) は、
DURATION 経過後にスクリプトが kill します。kill が効かない場合は -9 で
強制終了。`$APP_PID` の追跡が PID 1 に rebase されないよう注意。

`bash -c 'firefox &'` のように shell でバックグラウンド起動すると、
`$!` で取れる PID が shell のもので、firefox 本体ではないので注意。
スクリプトは直接 `firefox` を background に置く形 (`firefox &`) で
動作します。

## 連続実行 / 比較

iGPU と dGPU の挙動を比べる場合:

```sh
echo "=== iGPU baseline ==="
~/scripts/gpu_probe.sh -- /usr/bin/glxgears

echo "=== dGPU offload ==="
~/scripts/gpu_probe.sh -- env __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia /usr/bin/glxgears
```

## 自動テストスイート化

`~/configs/dgpu-apps.md` に書いた表をもとに、全アプリに対して
gpu_probe を回すバッチ:

```sh
#!/usr/bin/env bash
# ~/scripts/test-all-dgpu.sh
set -u
cd ~/scripts
for wrap in *-dgpu; do
  echo "=== $wrap ==="
  DURATION=10 QUIET=1 ./gpu_probe.sh -- ./"$wrap" --version >/dev/null
  case $? in
    0) echo "$wrap: PASS";;
    1) echo "$wrap: FAIL (idle)";;
    2) echo "$wrap: ERROR";;
  esac
done
```

ただし `--version` でアプリが exit してしまうものは検出できません。
そのアプリは別途 GUI を立ち上げる必要があります。

## 限界と注意

### power draw だけでは判定不能なケース

- **長時間のシェーダコンパイル**: GPU 起動まで数秒のラグがあるアプリ
  (Blender, ゲーム) では、最初の 8 秒では検出できない。`-d 30` などに
  延ばす
- **アプリ自体が GPU を使わないモード**: たとえばゲームの主メニュー
  (3D シーンなし)、Blender の起動直後 (空シーン) では低電力のまま
- **省電力に振れているとき**: NVIDIA driver の動的省電力で P0 → P3 → P8 と
  自動で落ちる。瞬間的な high power は捕捉できる

### nvidia-smi の精度

`nvidia-smi --format=csv -lms 500` は 500ms 周期。スパイクが 500ms 未満なら
取りこぼす可能性。重い処理なら問題ないが、瞬間的な GL コンテキスト
作成だけだと検出漏れがありえます。

### 測定中の他プロセス

GPU は他プロセスとの共有資源なので、測定中に裏で別アプリが GPU を
使っていると power draw が上がります。閾値ぎりぎりの判定は
信頼性が落ちる。クリーンな状態でテストするのが推奨。

## より厳密な検出

power draw + util だけで物足りないとき、`/proc/<pid>/maps` で
NVIDIA libs がロードされているかを直接見る方法も併用。詳しくは
[/proc/&lt;pid&gt;/maps の読み方](/tools/proc-maps/) で。

---

**次**: [/proc/&lt;pid&gt;/maps の読み方](/tools/proc-maps/)
