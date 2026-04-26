---
title: prime-select の正体と限界
description: Ubuntu系の prime-select コマンドが内部で何をしているか、なぜ Wayland では効果が限定的か
---

`prime-select` はもとは X11 時代に NVIDIA / Intel を切り替える単純なコマンド
でしたが、Wayland 時代になってその役割は曖昧化しています。「`prime-select nvidia`
にしたのに dGPU が動いていない」という現象を理解するために、内部実装を
覗きます。

## /usr/bin/prime-select の中身

```sh
$ which prime-select
/usr/bin/prime-select

$ head -30 $(which prime-select)
#! /usr/bin/python3
# Script to switch between NVIDIA and Intel graphics driver libraries.
# Usage: prime-select nvidia|intel|on-demand|query
```

中身は Python スクリプト。`Switcher` クラスが主要処理を持ちます。
触れるファイルは:

```python
self._power_profile_path  = '/etc/prime-discrete'
self._grub_path           = '/etc/default/grub'
self._grub_cmdline_start  = 'GRUB_CMDLINE_LINUX_DEFAULT='
self._old_blacklist_file  = '/etc/modprobe.d/blacklist-nvidia.conf'
self._blacklist_file      = '/lib/modprobe.d/blacklist-nvidia.conf'
self._nvidia_kms_file     = '/lib/modprobe.d/nvidia-kms.conf'
self._nvidia_runtimepm_file = '/lib/modprobe.d/nvidia-runtimepm.conf'
self._gdm_conf_file       = '/etc/gdm3/custom.conf'
```

GDM 用の設定ファイルへの参照があるが、KDE/SDDM では関係なし。

## 各モードがやっていること

### `prime-select nvidia` (Performance Mode)

Python コードを追うと、

1. `/etc/prime-discrete` に `on` を書く
2. `/lib/modprobe.d/blacklist-nvidia.conf` を **削除** (NVIDIA をブラックリスト
   から外す)
3. `/lib/modprobe.d/nvidia-kms.conf` を作成 (`options nvidia-drm modeset=1`)
4. `/lib/modprobe.d/nvidia-runtimepm.conf` を**削除** (runtime PM を切る)
5. (X11 の場合) `/etc/X11/xorg.conf` を生成
6. (GDM の場合) `/etc/gdm3/custom.conf` で `WaylandEnable=false` を設定
7. `update-initramfs -u` を呼ぶ

KDE/SDDM の場合 step 6 はスキップされ、step 5 も Wayland セッションでは
無意味になります。残るのは:

- modprobe ブラックリスト解除 → NVIDIA がロードされる
- modeset=1 設定 → これは on-demand でも同じ
- runtime PM 切る → dGPU が常時電源 ON、消費電力が増える

つまり Wayland 環境では **`prime-select nvidia` と `prime-select on-demand` の
実質的な違いは「dGPU が常時 ON か runtime suspend するか」だけ**で、
KWin が dGPU で動くようになるわけではない。

### `prime-select on-demand`

1. `/etc/prime-discrete` に `on-demand` を書く
2. `/lib/modprobe.d/blacklist-nvidia.conf` を**削除**
3. `/lib/modprobe.d/nvidia-kms.conf` を作成 (modeset=1)
4. `/lib/modprobe.d/nvidia-runtimepm.conf` を**作成** (`options nvidia "NVreg_DynamicPowerManagement=0x02"`)
5. xorg.conf 生成は**せず**
6. (GDM) WaylandEnable を残す
7. update-initramfs

これが Optimus の本来想定動作。dGPU は普段 P8 idle、`__NV_PRIME_RENDER_OFFLOAD=1`
を指定したアプリだけ起動。

### `prime-select intel`

1. `/etc/prime-discrete` に `off`
2. `/lib/modprobe.d/blacklist-nvidia.conf` を**作成**
3. xorg.conf 削除
4. update-initramfs

NVIDIA が完全にロードされない。dGPU は省電力 (PCI runtime PM が効けば D3cold
近くまで落ちる)、CUDA も使えない、`nvidia-smi` も `No devices were found` を返す。

### `prime-select query`

`/etc/prime-discrete` を読んで、

```python
if config == 'on':         return 'nvidia'
elif config == 'on-demand': return 'on-demand'
else:                      return 'intel'
```

を返すだけ。中身が壊れていても、ファイルを直接編集するだけで挙動が
変わるので、`prime-select` を経由せずに切り替えることも可能 (非推奨)。

## update-initramfs の意味

`prime-select` が最後に呼ぶ `update-initramfs` は、`/lib/modprobe.d/` の
変更を initrd に焼き込むため。これにより、起動初期 (initrd 段階) から
NVIDIA をロードする / しない / KMS を有効化する、を統一できます。

NVIDIA 系のパッケージは `/usr/share/initramfs-tools/hooks/nvidia` などで、
initrd ビルド時にカーネルモジュールと firmware を含めるためのフックを
仕込んでいます。

## なぜ Wayland では効果が限定的か

`prime-select nvidia` の本来の意図は「NVIDIA だけを使う」状態。X11 時代は
xorg.conf を書けばそれで Xorg がそうなったが、Wayland では:

- xorg.conf が無視される (KWin Wayland は読まない)
- KWin は boot_vga=1 の iGPU を primary に選ぶ
- 結果、`prime-select nvidia` でも KWin は iGPU で動く
- ただし dGPU は常時 ON 状態になっている (runtime PM 切られているので)

つまり「電気だけ食って、効果無し」という最悪の状態になり得ます。
**Wayland では基本的に `on-demand` を選ぶのが推奨**です。

```sh
sudo prime-select on-demand
sudo reboot
```

これで、

- dGPU は P8 idle で待機 (consume ~2W)
- アプリ毎に `__NV_PRIME_RENDER_OFFLOAD=1` で起こす

という運用になります。

## 確認コマンド

切替後の状態確認:

```sh
# モード
prime-select query

# /etc/prime-discrete
cat /etc/prime-discrete

# blacklist 状態
ls /lib/modprobe.d/blacklist-nvidia.conf 2>/dev/null && echo "NVIDIA blacklisted" || echo "NVIDIA not blacklisted"

# runtime PM 設定
ls /lib/modprobe.d/nvidia-runtimepm.conf 2>/dev/null && cat /lib/modprobe.d/nvidia-runtimepm.conf

# 実際の電力状態
nvidia-smi --query-gpu=power.draw,pstate --format=csv,noheader

# PCI runtime PM
cat /sys/bus/pci/devices/0000:01:00.0/power/control
cat /sys/bus/pci/devices/0000:01:00.0/power/runtime_status
```

## 推奨設定 (本サイト)

著者の運用は:

```sh
sudo prime-select on-demand
```

そのうえで、個別アプリ (Chrome, Steam, Blender, OBS) を wrapper スクリプト
経由で `__NV_PRIME_RENDER_OFFLOAD=1` 付きで起動。dGPU は普段 idle、
重いアプリ起動時だけ起きる。これがバッテリー寿命と性能のバランスが
取れた構成です。

詳細は [per-app offload](/practical/per-app-offload/) と
[アプリ別ガイド](/apps/chrome/) で。

## prime-select を使わない選択肢

`prime-select` を経由せずに同等のことをやるなら:

```sh
# on-demand 相当
echo "on-demand" | sudo tee /etc/prime-discrete
sudo rm -f /lib/modprobe.d/blacklist-nvidia.conf
sudo tee /lib/modprobe.d/nvidia-kms.conf <<'EOF'
options nvidia-drm modeset=1
EOF
sudo tee /lib/modprobe.d/nvidia-runtimepm.conf <<'EOF'
options nvidia "NVreg_DynamicPowerManagement=0x02"
EOF
sudo update-initramfs -u
```

ただし `prime-select` を使ったほうがエッジケース (古い blacklist ファイルの
削除など) も網羅されるので、**普通は `prime-select` を使うのが確実**です。

---

**前**: [Safety Practices](/practical/safety/) /
**次**: [per-app offload セットアップ](/practical/per-app-offload/)
