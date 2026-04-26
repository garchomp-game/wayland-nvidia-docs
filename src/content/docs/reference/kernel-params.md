---
title: カーネルパラメータと modprobe.d 設定
description: nvidia-drm.modeset, nvidia.NVreg_*, etc — GPU 関連のカーネル/モジュール設定
---

NVIDIA driver と Linux カーネルの境界で効くパラメータの一覧。

## カーネルコマンドライン経由

`/proc/cmdline` で確認。設定は `/etc/default/grub` の `GRUB_CMDLINE_LINUX_DEFAULT`
を編集して `update-grub`。

### `nvidia-drm.modeset=1`

Wayland で NVIDIA を使う場合の **必須**設定。ただし modprobe.d で設定
されていれば cmdline は不要。

```sh
$ sudo cat /sys/module/nvidia_drm/parameters/modeset
Y    # ← 有効
```

### `nvidia-drm.fbdev=1`

NVIDIA driver 545+ で。ブート時の framebuffer console を NVIDIA で提供。
MUXless では効果なし (panel が iGPU 直結)。

### `nvidia.NVreg_OpenRmEnableUnsupportedGpus=1`

新世代 GPU で driver 側がまだ `unsupported` 扱いしているハードウェア向けに
有効化フラグ。通常は不要。

## modprobe.d 経由

`/etc/modprobe.d/*.conf` または `/lib/modprobe.d/*.conf` で設定。
`update-initramfs -u` で反映。

`/etc/` は管理者編集用、`/lib/` はパッケージ提供。優先度は alphabetical
で同名なら etc が勝つ。

### nvidia_drm モジュール

```
options nvidia-drm modeset=1
options nvidia-drm fbdev=1
```

### nvidia モジュール

最も多用される NVreg_* オプション:

#### `NVreg_PreserveVideoMemoryAllocations=1`

suspend/resume での VRAM 内容保全。**推奨: 1**。これが無いと sleep 復帰後に
画面が壊れる。

#### `NVreg_TemporaryFilePath=/var`

VRAM 退避先。/var の容量に注意 (8GB VRAM なら 8GB 分の swap-like 領域が
必要)。

```
options nvidia "NVreg_PreserveVideoMemoryAllocations=1"
options nvidia "NVreg_TemporaryFilePath=/var"
```

#### `NVreg_DynamicPowerManagement=<value>`

dGPU の runtime power management 制御。

| 値 | 意味 |
| --- | --- |
| `0x00` | 無効 (常時 ON) |
| `0x01` | coarse-grained (アイドル数分後に suspend) |
| `0x02` | fine-grained (アクティブクライアントが居なくなれば即 suspend) |

`prime-select on-demand` だと自動的に `0x02` が設定される。

```
options nvidia "NVreg_DynamicPowerManagement=0x02"
```

#### `NVreg_UsePageAttributeTable=1`

メモリパフォーマンス改善。デフォルト 1 だが、明示的に設定したい場合。

#### `NVreg_EnableGpuFirmware=1`

GSP firmware を有効化 (Turing+)。デフォルト有効、無効化で driver 動作は
変わるが基本的にいじらない。

#### `NVreg_EnableMSI=1`

MSI 割り込み有効。デフォルト 1。

#### `NVreg_RegistryDwords="..."`

特殊なレジストリエントリ設定。NVIDIA サポートから指示された場合のみ。

### blacklist

NVIDIA を起動時にロードしないようにする (intel mode 用)。

```
# /lib/modprobe.d/blacklist-nvidia.conf
blacklist nvidia
blacklist nvidia-drm
blacklist nvidia-modeset
blacklist nvidia-uvm
alias nvidia off
alias nvidia-drm off
alias nvidia-modeset off
alias nvidia-uvm off
```

`prime-select intel` でこのファイルが作られる。

### nouveau のブラックリスト

NVIDIA proprietary を使う場合、open source の nouveau を無効化。
`/lib/modprobe.d/nvidia-graphics-drivers.conf` でデフォルト設定:

```
blacklist nouveau
blacklist lbm-nouveau
blacklist nova
blacklist nova_core
alias nouveau off
alias lbm-nouveau off
```

### 設定変更後の反映

```sh
sudo update-initramfs -u -k all
sudo reboot
```

## 確認コマンド

### 現在のロード状態

```sh
lsmod | grep -E "nvidia|i915|nouveau"
```

### モジュールパラメータの実際値

```sh
sudo cat /sys/module/nvidia/parameters/NVreg_PreserveVideoMemoryAllocations
sudo cat /sys/module/nvidia/parameters/NVreg_DynamicPowerManagement
sudo cat /sys/module/nvidia_drm/parameters/modeset
sudo cat /sys/module/nvidia_drm/parameters/fbdev
```

### モジュールがどのパスからロードされたか

```sh
modinfo nvidia | grep filename
# /lib/modules/<kernel>/updates/dkms/nvidia.ko.zst
```

### initramfs の中身

```sh
sudo lsinitramfs /boot/initrd.img-$(uname -r) | grep -i nvidia
```

initramfs に NVIDIA モジュールが含まれているか確認。

## Power management 系の確認

### PCI runtime PM

```sh
# control: auto なら runtime PM 有効
cat /sys/bus/pci/devices/0000:01:00.0/power/control

# runtime_status: D0 (active), D3hot (suspended), D3cold (deep suspend)
cat /sys/bus/pci/devices/0000:01:00.0/power/runtime_status
```

`on-demand` モードで dGPU が idle なら `runtime_status=suspended` になる。

### nvidia-smi での power state

```sh
nvidia-smi --query-gpu=power.draw,pstate,memory.used --format=csv,noheader
```

| pstate | 意味 |
| --- | --- |
| `P0` | 最大性能 |
| `P1` `P2` `P3` | 中間 |
| `P5` | アイドル直前 |
| `P8` | 最低消費電力 (アイドル) |

## 古い/特殊なパラメータ

### `NVreg_ModifyDeviceFiles=0`

NVIDIA driver による `/dev/nvidia*` の権限変更を抑止。systemd-tmpfiles で
別途管理したい場合。

### `NVreg_EnableStreamMemOPs=1`

CUDA stream 操作の最適化。compute 用途なら有効化検討。

### `NVreg_EnablePCIeGen3=1`

PCIe Gen3 を強制 (古い GPU/marketplace で意味があった)。現在は不要。

### `NVreg_ResmanDebugLevel=...`

ドライバ内部の debug 出力レベル。サポートからの指示時のみ。

## /etc 直接編集 vs /lib

| 場所 | 性質 | 推奨度 |
| --- | --- | --- |
| `/etc/modprobe.d/*.conf` | 管理者編集用 | 自分で書くならこっち |
| `/lib/modprobe.d/*.conf` | パッケージ提供 | 編集すると apt update で上書き |
| `/usr/lib/modprobe.d/*.conf` | distro 標準 | 編集しない |

`prime-select` は `/lib/modprobe.d/` に書く設計だが、本サイトのユーザーが
カスタム値を入れたい場合は `/etc/modprobe.d/` に書くのが正解。

## 例: dGPU を完全無効化したい

```sh
# /etc/modprobe.d/disable-nvidia.conf
blacklist nvidia
blacklist nvidia-drm
blacklist nvidia-modeset
blacklist nvidia-uvm

sudo update-initramfs -u -k all
sudo reboot
```

これで dGPU が PCIe runtime PM で D3cold まで落ちて、消費電力ほぼゼロに
なります。後で復活させたいときは file を消して再 reboot。

## 例: GSP firmware を強制無効化 (デバッグ用)

GSP 関連のバグが疑われるとき:

```sh
# /etc/modprobe.d/nvidia-no-gsp.conf
options nvidia NVreg_EnableGpuFirmware=0

sudo update-initramfs -u -k all
sudo reboot
```

ハードウェアのファームウェアレイヤーをスキップしてホスト側ドライバで全制御
する。本来 GSP に任せるべき機能 (パワーマネジメントの一部) が動かなくなる
場合があるので、デバッグ目的のみ。

---

**前**: [Chrome flags](/reference/chrome-flags/) /
**次**: [このマシンの諸元](/reference/this-machine/)
