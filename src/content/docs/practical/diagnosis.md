---
title: 診断チェックリスト
description: 何かを変える前に、自分の環境がどうなっているかを正確に把握するためのコマンド集
---

「動かない」と言う前に、まず**現状を数値で把握**する。これがすべての出発点です。
このページのコマンドはすべて読み取り専用、システムを変更しません。

## ハードウェア層

### GPU の物理構成

```sh
# PCI デバイス列挙
lspci -nnk | grep -A 3 -E "VGA|3D|Display"
```

期待される出力例:

```
00:02.0 VGA compatible controller [0300]: Intel Corporation CometLake-H ... [8086:9bc4]
        Subsystem: Dell ...
        Kernel driver in use: i915
01:00.0 3D controller [0302]: NVIDIA Corporation TU116M [GeForce GTX 1660 Ti Mobile] [10de:2191]
        Subsystem: Dell ...
        Kernel driver in use: nvidia
```

**チェックポイント**:

- iGPU が `VGA compatible controller`、dGPU が `3D controller` になっていれば
  典型的な MUXless Optimus
- 両方が `VGA compatible controller` だと MUX 付きの可能性。BIOS設定を確認
- `Kernel driver in use:` が `nvidia` (proprietary) または `nouveau` (OSS)

### MUX 付きかどうかの判定

```sh
# eDP コネクタが iGPU 側だけにあるか、両方にあるか
for c in /sys/class/drm/card*/card*-*/status; do
  echo "$c = $(cat $c)"
done
```

iGPU側の `card1-eDP-1` が `connected`、dGPU側に `card2-eDP-*` が無ければ
MUXless 確定。

```sh
# dmesg で NVIDIA が CRTC を見つけられないかどうか
sudo dmesg | grep -E "Cannot find any crtc|nvidia.*crtc"
```

`Cannot find any crtc or sizes` が出ていれば MUXless。

### BIOS の switchable graphics モード

```sh
# Switchable Graphics 設定を確認できる場合がある (ベンダ依存)
sudo dmidecode -s bios-version
sudo dmidecode -s system-product-name
```

具体的な BIOS 設定は再起動して BIOS UI で確認してください。Dell G3 15 3500
のような MUXless 機ではそもそも切替メニューが存在しません。

## カーネル層

### NVIDIA モジュールのロード状態

```sh
lsmod | grep -E "nvidia|i915|nouveau"
```

期待:

```
nvidia_uvm     2109440  2
nvidia_drm      143360  1
nvidia_modeset 1634304  1 nvidia_drm
nvidia       104099840  8 nvidia_uvm,nvidia_drm,nvidia_modeset
i915           5095424 44
```

`nouveau` が居る場合は proprietary が動いていない。

### モジュールのバージョンとパス

```sh
modinfo nvidia | grep -E "^(version|filename|license)"
modinfo nvidia_drm | grep -E "^(version|filename)"
```

DKMS 経由なら `/lib/modules/$(uname -r)/updates/dkms/nvidia.ko.zst` のはず。

### nvidia-drm.modeset の値

```sh
sudo cat /sys/module/nvidia_drm/parameters/modeset
sudo cat /sys/module/nvidia_drm/parameters/fbdev   # 545+
```

両方が `Y` なら理想的。`modeset=N` だと Wayland では使えません。

### カーネルパラメータ

```sh
cat /proc/cmdline
grep CMDLINE /etc/default/grub
ls /etc/default/grub.d/ 2>/dev/null
```

`nvidia-drm.modeset=1` は cmdline に無くても、modprobe.d で設定されていれば
OK (本サイトの環境はその形)。

## DRM デバイス層

### `/dev/dri/` の確認

```sh
ls -la /dev/dri/by-path/
ls -la /dev/dri/

# どのドライバがどのカードに紐付いているか
for c in /sys/class/drm/card*/device; do
  if [ -d "$c" ]; then
    drv=$(basename "$(readlink -f "$c/driver")" 2>/dev/null)
    vid=$(cat "$c/vendor")
    did=$(cat "$c/device")
    echo "$c -> driver=$drv vendor=$vid device=$did"
  fi
done

# boot_vga フラグ
for c in /sys/class/drm/card*/device/boot_vga; do
  echo "$c = $(cat "$c")"
done
```

### 各カードの connector 状態

```sh
for s in /sys/class/drm/card*/card*-*/status; do
  echo "$s = $(cat "$s")"
done
```

iGPU 側に eDP が `connected`、dGPU 側に `disconnected` 多数なら正常な
MUXless 構成。

## ユーザー空間層

### NVIDIA パッケージ群

```sh
dpkg -l | grep -iE "nvidia|libnvidia"
```

最低限あるべきパッケージ:

- `nvidia-driver-580` (or 同 -open)
- `nvidia-dkms-580`
- `libnvidia-gl-580`
- `libnvidia-egl-wayland1`
- `nvidia-prime`

`nvidia-settings` のバージョンは driver より古いことが多いが (Ubuntu 仕様)
害はない。

### apt で利用可能なバージョン

```sh
apt policy nvidia-driver-580 nvidia-driver-580-open libnvidia-egl-wayland1 nvidia-prime
```

### prime-select の状態

```sh
prime-select query
cat /etc/prime-discrete
```

| query 出力 | /etc/prime-discrete 内容 | 意味 |
| --- | --- | --- |
| `nvidia` | `on` | NVIDIA 有効、Performance Mode (X11時代の名残) |
| `intel` | `off` | NVIDIA 無効、iGPU only |
| `on-demand` | `on-demand` | アプリ毎に offload |

### GLVND と EGL ICD

```sh
ls /usr/share/glvnd/egl_vendor.d/
cat /usr/share/glvnd/egl_vendor.d/10_nvidia.json
ls /usr/share/vulkan/icd.d/
```

両方のベンダーが登録されていることを確認。

## 動作確認

### 通常起動の GL renderer

```sh
glxinfo -B | grep -E "OpenGL (vendor|renderer|version)"
```

iGPU 経路:

```
OpenGL vendor string: Intel
OpenGL renderer string: Mesa Intel(R) UHD Graphics (CML GT2)
```

### offload 経路

```sh
__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia   glxinfo -B | grep -E "OpenGL (vendor|renderer)"
```

期待:

```
OpenGL vendor string: NVIDIA Corporation
OpenGL renderer string: NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2
```

ここで NVIDIA が出るなら、PRIME offload は機能しています。次は
KWin Wayland と compositor 側の状態。

### KWin の現在の GPU

```sh
qdbus6 org.kde.KWin /KWin supportInformation | head -60
```

期待:

```
OpenGL vendor string: Intel
OpenGL renderer string: Mesa Intel(R) UHD Graphics (CML GT2)
OpenGL platform interface: EGL
```

→ KWin compositor は iGPU で動いている。これは正常 (MUXless では変えられない)。

### nvidia-smi の baseline

```sh
nvidia-smi --query-gpu=power.draw,utilization.gpu,pstate,memory.used --format=csv,noheader
```

何もしていない時のアイドル状態:

```
2.10 W, 0 %, P8, 1 MiB
```

P8 (lowest power state) で 2W 前後ならアイドル正常。これが基準値です。

## 設定ファイル層

### Xorg 設定 (Wayland 環境では基本不在のはず)

```sh
ls -la /etc/X11/xorg.conf 2>/dev/null
ls /etc/X11/xorg.conf.d/
cat /etc/X11/xorg.conf.d/*.conf 2>/dev/null
```

`/etc/X11/xorg.conf` が存在する場合は、過去に `prime-select` が書き残した
可能性。Wayland では不要だが、Xwayland のための GLX 経路に影響する可能性は
あるので、削除する前に内容確認 (本サイトは原則として削除しない方針)。

### modprobe.d

```sh
ls /etc/modprobe.d/ | grep -iE "nvidia|blacklist"
cat /etc/modprobe.d/nvidia*.conf 2>/dev/null
ls /lib/modprobe.d/ | grep -iE "nvidia"
cat /lib/modprobe.d/nvidia*.conf 2>/dev/null
```

`options nvidia_drm modeset=1` がどこかにあれば OK。
**読むだけ**で、変更はしない。

### SDDM 設定

```sh
cat /etc/sddm.conf 2>/dev/null
ls /etc/sddm.conf.d/
cat /etc/sddm.conf.d/*.conf
```

`DisplayServer=wayland` と `CompositorCommand=kwin_wayland --drm ...` が
あれば標準の Wayland セッション。

### 環境変数

```sh
# 現在のセッション
env | grep -E "WAYLAND|GBM|GLX|KWIN|EGL|VK_|^NV|^__NV|VDPAU|MOZ_|__GL|XDG_SESSION" | sort

# Plasma セッション env オーバーライド
ls ~/.config/plasma-workspace/env/ 2>/dev/null
```

## journalctl の確認

### システムログ (現在のブート)

```sh
journalctl -b 0 --no-pager | grep -iE "nvidia|drm|i915|kwin|sddm|wayland" | head -100
```

赤信号:

- `nvidia: module verification failed: signature and/or required key missing` → 単なる warning、無視可
- `Cannot find any crtc or sizes` → MUXless の確認
- `nvidia-powerd[NNN]: ERROR! Error in getting the NvPCF static configuration` → 単なる warning、特定機種の SBIOS 制約。実害なし

### ユーザーログ (現在のブート)

```sh
journalctl --user -b 0 --no-pager | grep -iE "kwin|wayland|nvidia|drm" | head -100
```

KWin の `No backend specified, automatically choosing drm` などが見えるはず。

## まとめ

```sh
# 一発確認スクリプト (read-only)
{
  echo "## /proc/cmdline"; cat /proc/cmdline
  echo "## boot_vga"; for c in /sys/class/drm/card*/device/boot_vga; do echo "$c = $(cat $c)"; done
  echo "## drm device drivers"; for c in /sys/class/drm/card*/device; do [ -f "$c/vendor" ] && echo "$c -> $(cat $c/vendor):$(cat $c/device) -> $(basename $(readlink -f $c/driver) 2>/dev/null)"; done
  echo "## prime-select"; prime-select query
  echo "## /etc/prime-discrete"; cat /etc/prime-discrete 2>/dev/null
  echo "## glxinfo default"; glxinfo -B 2>/dev/null | grep "OpenGL renderer"
  echo "## glxinfo offload"; __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia glxinfo -B 2>/dev/null | grep "OpenGL renderer"
  echo "## kwin renderer"; qdbus6 org.kde.KWin /KWin supportInformation | grep "OpenGL renderer" | head -1
  echo "## nvidia-smi"; nvidia-smi --query-gpu=power.draw,pstate --format=csv,noheader
}
```

これだけ走らせれば、自分が今どのモードで動いているか一望できます。

---

**次**: [Safety Practices — 壊さないための保険](/practical/safety/)
