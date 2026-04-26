---
title: /proc/&lt;pid&gt;/maps でロード済みライブラリを直接見る
description: アプリの GPU process がどの GL/EGL/Vulkan ICD を実際にロードしているかを Linux のプロセスメモリマップから確認する
---

`/proc/<pid>/maps` は Linux カーネルがプロセスのアドレス空間を露出する
擬似ファイル。**そのプロセスにロードされているすべての共有ライブラリ**を
列挙できます。GPU 関連の検証では、power draw による間接的な計測だけでなく、
**libGLX_nvidia.so がロードされているか直接確認**できる強力なツールです。

## /proc/<pid>/maps の読み方

```sh
$ cat /proc/$$/maps | head -10
55a8e7c4f000-55a8e7c5d000 r--p 00000000 fd:01 1234567 /usr/bin/bash
55a8e7c5d000-55a8e7d3e000 r-xp 0000e000 fd:01 1234567 /usr/bin/bash
...
7f8e3c000000-7f8e3c021000 r--p 00000000 fd:01 1234890 /usr/lib/x86_64-linux-gnu/libc.so.6
...
```

列の意味:

```
[address-range] [perms] [offset] [dev] [inode] [pathname]
```

`[pathname]` が知りたい情報。これに `lib*nvidia*` や `libGLX_*` が
出ているかを grep するだけで、その process が NVIDIA GL を使ってるか
判定できます。

## ターゲット process の特定

### 単一プロセスの場合

```sh
APPPID=$(pgrep -x <app-name>)
echo "PID: $APPPID"
```

### マルチプロセスのアプリ (Chrome, Electron 等)

ブラウザは「browser process + gpu process + renderer process + ...」と
複数 process に分かれており、GPU を実際に使うのは **gpu-process** だけ。

```sh
# Chrome の gpu-process を特定
ps -eo pid,args | grep -- "--type=gpu-process" | grep -v grep
```

または:

```sh
pgrep -af "google-chrome" | awk '/--type=gpu-process/ {print $1}'
```

`pgrep -f` のパターンに自分のシェルがマッチして自分自身の PID を返すことが
あるので、`grep -v grep` や exe path のチェックを併用するのが安全。

## NVIDIA libs が居るか確認

```sh
GPU_PID=...
grep -oE "/[^ ]*lib(GLX|EGL|GLESv2|nvidia|cuda)[^ ]*\.so[^ ]*" /proc/$GPU_PID/maps | sort -u
```

期待する出力 (NVIDIA path にいる場合):

```
/usr/lib/x86_64-linux-gnu/libGL.so.1.7.0
/usr/lib/x86_64-linux-gnu/libGLX.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGLX_nvidia.so.580.142
/usr/lib/x86_64-linux-gnu/libGLdispatch.so.0.0.0
/usr/lib/x86_64-linux-gnu/libnvidia-allocator.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-glcore.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-glsi.so.580.142
/usr/lib/x86_64-linux-gnu/libnvidia-tls.so.580.142
```

これが見えれば、**確実に NVIDIA driver の GL 実装がロードされている**。
power draw 計測より直接的な証拠です。

逆に Mesa の場合:

```
/usr/lib/x86_64-linux-gnu/dri/iris_dri.so
/usr/lib/x86_64-linux-gnu/libEGL_mesa.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGLX_mesa.so.0.0.0
/usr/lib/x86_64-linux-gnu/libgallium-26.0.3.so
```

## ワンショットスクリプト

`~/scripts/check_app_libs.sh`:

```sh
#!/usr/bin/env bash
# Launch an app via wrapper, find its gpu-process child, dump loaded libs.
set -uo pipefail

WRAPPER=$1; shift
PROBE_DIR=$(mktemp -d)
trap 'rm -rf "$PROBE_DIR"' EXIT

"$WRAPPER" "$@" >"$PROBE_DIR/log" 2>&1 &
LAUNCHER_PID=$!

GPU_PID=
for i in $(seq 1 30); do
  for pid in /proc/[0-9]*/cmdline; do
    [ -r "$pid" ] || continue
    cl=$(tr '\0' ' ' <"$pid" 2>/dev/null)
    case "$cl" in
      *"--type=gpu-process"*)
        bn=$(basename "$(dirname "$pid")")
        exe=$(readlink -f "/proc/$bn/exe" 2>/dev/null)
        case "$exe" in
          *chrome*|*electron*|*firefox*) GPU_PID=$bn; break 2 ;;
        esac
        ;;
    esac
  done
  sleep 0.3
done

if [ -z "${GPU_PID:-}" ]; then
  # multi-process でないアプリ。launcher 直下を見る
  GPU_PID=$(pgrep -P $LAUNCHER_PID | head -1)
  [ -z "$GPU_PID" ] && GPU_PID=$LAUNCHER_PID
fi

echo "process pid: $GPU_PID"
echo
echo "=== libs (NVIDIA/Mesa/EGL/GLX/drm/gbm/cuda) ==="
awk '/lib(GL|EGL|GLX|GLdispatch|nvidia|drm|gbm|VkICD|vulkan|cuda)/{print $NF}' \
  /proc/$GPU_PID/maps 2>/dev/null | sort -u

echo
echo "=== nvidia-smi ==="
nvidia-smi --query-gpu=power.draw,utilization.gpu,pstate --format=csv,noheader

# Cleanup
kill $LAUNCHER_PID 2>/dev/null
sleep 1
pkill -P $LAUNCHER_PID 2>/dev/null
```

使い方:

```sh
chmod +x ~/scripts/check_app_libs.sh
~/scripts/check_app_libs.sh ~/scripts/chrome-dgpu --user-data-dir=/tmp/x --new-window chrome://gpu
```

## 環境変数の確認

`/proc/<pid>/environ` で、その process がどの env vars を持っているかも
確認できます。`__NV_PRIME_RENDER_OFFLOAD=1` がちゃんと届いているかを
チェックするのに有用。

```sh
tr '\0' '\n' </proc/$GPU_PID/environ | grep -E "^(__NV|__GLX|__EGL|__VK|GBM)"
```

ただし**サンドボックス化された process** (Chrome の gpu-process など) では、
seccomp や namespace の影響で `/proc/<pid>/environ` が空に見えることが
あります。これはセキュリティ機能で、サンドボックス側が `environ` の可視性を
制限するため。

そういう場合でも env vars は内部で機能しています (libc の `getenv` は
動く)。`maps` でロード済みライブラリが正しいなら、env vars は届いて
いる、と推定して大丈夫。

## cmdline と argv の確認

```sh
# cmdline (NULL区切り)
tr '\0' ' ' </proc/$GPU_PID/cmdline; echo

# 自身のバイナリパス
readlink -f /proc/$GPU_PID/exe

# CWD
readlink -f /proc/$GPU_PID/cwd

# 開いている FD (DRMデバイスを開いているか確認)
ls -la /proc/$GPU_PID/fd | grep -E "(dri|nvidia)"
```

GPU process が `/dev/dri/renderD129` (NVIDIA) を開いていれば、確実に NVIDIA を
触っています。`/dev/nvidia0`, `/dev/nvidiactl` が開いているのも判定材料。

## 制約

### root 権限の壁

他ユーザーの process の `maps`/`environ`/`fd` は root でないと読めません。
自分の process なら問題なし。

### サンドボックスの可視性制限

Chrome の gpu-process は一部の `/proc/<pid>/*` をフィルタしている可能性が
あります。`maps` と `cmdline` は読めるが `environ` と `fd` は空、というケース
あり。

### 一時的にしか居ないプロセス

ワンショットツール (glxinfo など) は秒で終わる。`maps` を取る前に消えている
ことがあります。`gdb -p $PID` などでサスペンドする手もあるが、専用の
タイミング制御が必要。

## まとめ

`/proc/<pid>/maps` は **「実際にロードされたライブラリ」** という、
最も信頼できる客観的な証拠を提供します。power draw が嘘をつくケース (省電力で
即落ちなど) でも、`libGLX_nvidia.so` がマップされていれば「NVIDIA path に
入った」ことは確定します。

per-app offload の検証では、

1. `gpu_probe.sh` で power 観測
2. 怪しいときは `/proc/<gpu-pid>/maps` で直接確認

の二段階体制が無難です。

---

**前**: [gpu_probe.sh](/tools/gpu-probe/) /
**次**: [chrome://gpu の読み方](/tools/chrome-gpu/)
