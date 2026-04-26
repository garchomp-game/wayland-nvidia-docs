---
title: Chrome の GPU process crash limit
description: Chromium が連続クラッシュ時に HW 加速を全停止する仕組みと、その解除方法
---

Chrome / Chromium 系ブラウザは、**GPU process が短時間に 3 回クラッシュ**
すると、その後の GPU 機能を全停止 (Software only) に切り替えます。
これはセキュリティとユーザー体験を両立するための保護機能ですが、トラブル
原因が解消しても残り続けるとイライラの元になります。

## 症状

`chrome://gpu` を開くと:

```
Graphics Feature Status
=======================
Canvas: Software only. Hardware acceleration disabled
Compositing: Software only. Hardware acceleration disabled
OpenGL: Disabled
Rasterization: Software only. Hardware acceleration disabled
WebGL: Disabled
[全部 Software only / Disabled]

Problems Detected
=================
GPU process was unable to boot: GPU access is disabled due to frequent crashes.
Disabled Features: all

Driver Information
==================
GPU process crash count: 3
```

`crash count: 3` でロックされた状態。

## 仕組み

Chromium のソース (`gpu_data_manager_impl_private.cc`) で:

```cpp
const int kCrashLimit = 3;

// GpuProcessHost::OnProcessCrashed が呼ばれるたびにカウント
if (gpu_process_crash_count >= kCrashLimit) {
  // HW 加速を全停止
  blocklisted_features = ALL_GPU_FEATURES;
}
```

クラッシュは `GpuProcessHost::RecentlyCrashedHash()` で時間窓 (デフォルト
60 秒) 内のものだけ数える、という時間管理もあります。古いクラッシュは
時間が経てば自動でリセット。

## 永続化されるか

**現在の Chromium 実装では、GPU process crash count は基本的にメモリ上の
状態であり、Chrome を完全終了すると 0 にリセットされます**。
`Local State` JSON に永続化される `hardware_acceleration_mode` というフラグは
あるが、これは「ユーザーが UI から HW 加速を切ったか」を覚えているだけで、
crash count とは別。

つまり:

1. クラッシュ発生
2. crash count: 3 で blocklist
3. **Chrome を完全終了** (タスクトレイ常駐含む)
4. **Chrome を再起動**
5. crash count は 0 に戻る

この再起動で原因 (env vars、フラグ等) が改善されていれば、HW 加速が
再び有効になります。

## 完全終了の手順

タスクトレイ常駐や Chrome のバックグラウンドサービス (`chrome --type=...`)
が残っていると、新しい起動が「同じセッション」と判断されて crash count を
引き継ぐことがあります。

確実に殺す:

```sh
# Chrome に関する全プロセス
pgrep -af google-chrome

# 全部殺す
pkill -f google-chrome
sleep 2
pkill -9 -f google-chrome    # 残ってたら強制
```

その後、改善した wrapper / フラグで起動。

## Local State の確認

念のため、Local State に GPU disable フラグが入っていないか確認:

```sh
python3 -c "
import json
data = json.load(open('/home/$(whoami)/.config/google-chrome/Local State'))
gpu_section = data.get('gpu', {})
hw_mode = data.get('hardware_acceleration_mode_previous')
print('hardware_acceleration_mode_previous:', hw_mode)
print('gpu section:', json.dumps(gpu_section, indent=2)[:500])
"
```

`hardware_acceleration_mode_previous: True` なら問題なし。`False` なら、
ユーザーが UI から「ハードウェア アクセラレーションを使用する」を OFF に
した可能性。ON に戻す:

Chrome → 設定 → システム → 「ハードウェア アクセラレーションが使用可能な
場合は使用する」を ON。

## クラッシュの原因を断つ

リセットしただけでは、原因が残っていると同じ流れで再びクラッシュします。
本サイトで遭遇したケースは:

### Wayland ozone での dma-buf import 失敗

```
[ERROR] eglCreateImage failed with 0x00003004
```

→ `--ozone-platform=x11` で逃がす ([dma-buf-failure](/troubleshooting/dma-buf-failure/))

### NVIDIA driver と Mesa の interop バグ

driver と Mesa のバージョン不整合。両方を最新にすれば解消することが多い:

```sh
sudo apt upgrade
sudo update-initramfs -u
sudo reboot
```

### ANGLE の初期化失敗

`--use-angle=gl` で動かないアプリは `--use-gl=desktop` (legacy) で逃げる:

```
exec ... chrome --ozone-platform=x11 --use-gl=desktop "$@"
```

ただし legacy GL は Chromium で deprecated 進行中なので、長期運用には
向かない。

## 強制リセットの手段

最終手段として、profile ごと再生成する:

```sh
# Chrome を完全終了

# profile を退避
mv ~/.config/google-chrome ~/.config/google-chrome.bak.$(date +%s)

# Chrome を再起動 — 新しいプロファイルが生成される
google-chrome
```

ただしブックマーク、履歴、拡張機能、ログイン情報等が消えます。Sync が
有効なら大半が戻ってきますが、リスクがあるので最終手段です。

選択的に消すなら:

```sh
# GPUキャッシュだけ消す
rm -rf ~/.config/google-chrome/Default/GPUCache
rm -rf ~/.config/google-chrome/Default/Service\ Worker/CacheStorage
rm -rf ~/.config/google-chrome/ShaderCache
```

## デバッグフラグ

クラッシュの原因を特定するためのフラグ:

```sh
# 詳細ログを stderr に出す
google-chrome --enable-logging=stderr --v=1 \
  --log-gpu-control-list-decisions

# GPU process を独立 console で起動
google-chrome --gpu-startup-dialog
# ↑ GPU process 起動時にダイアログを出して止まる。gdb attach 用

# 内部ロギング
google-chrome --enable-logging --vmodule="*gpu*=2"
```

`/tmp/chrome_debug.log` 等にログが出る場合は そこを確認。

## まとめ

GPU process crash limit は **メモリ上の状態** で、Chrome を完全終了すると
リセットされます。原因 (Wayland ozone での dma-buf interop など) を
解消した上で再起動すれば、HW 加速が戻ってきます。

永続的に「全機能 disable」にロックされる仕組みは Chromium 本体には無く、
それが起きたように見える場合は、ユーザー設定 (`Local State` の
`hardware_acceleration_mode`) を確認してください。

---

**前**: [Black Screen Recovery](/troubleshooting/black-screen-recovery/) /
**次**: [dma-buf import failure](/troubleshooting/dma-buf-failure/)
