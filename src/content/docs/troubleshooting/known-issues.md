---
title: 既知の問題リスト
description: NVIDIA proprietary + Wayland + Plasma 6 環境で報告されているバグと回避策のまとめ
---

執筆時点 (2026-04) での既知の問題と回避策。状況は driver / KWin / Chromium の
バージョンで変わるので、新しい情報は upstream を参照してください。

## NVIDIA driver 側

### 1. Wayland dma-buf modifier import の互換性問題

**症状**: `eglCreateImage failed with 0x3004` で GPU process がクラッシュ。

**原因**: NVIDIA EGL が Mesa が確保した dma-buf の Intel/AMD modifier を
解釈できない。

**回避**: アプリを Xwayland 経由で動かす (`--ozone-platform=x11` 等)。

**追跡**: NVIDIA Developer Forum の Wayland カテゴリ、
[Chromium Issue Tracker](https://issues.chromium.org/) で "wayland nvidia"。

### 2. suspend/resume 後の画面崩壊

**症状**: ノート PC を sleep → wake すると、画面が真っ黒、または乱れる。

**原因**: NVIDIA driver の VRAM 退避/復元が時々失敗する。

**回避**:

- `/etc/modprobe.d/nvidia-graphics-drivers-kms.conf` に
  `options nvidia NVreg_PreserveVideoMemoryAllocations=1` (デフォルトで設定済み)
- `nvidia-suspend.service` `nvidia-resume.service` `nvidia-hibernate.service` が
  enabled になっていることを確認:
  ```sh
  systemctl is-enabled nvidia-suspend nvidia-resume nvidia-hibernate
  ```

それでも起きる場合は `Ctrl+Alt+F3` → `Ctrl+Alt+F1` で TTY を経由して
セッションを再アクティベートすると戻る。

### 3. Vulkan + Wayland surface present の不安定

**症状**: Vulkan アプリ (DXVK 経由のゲーム、native Vulkan) が Wayland 直接
present で frame drop / 黒画面。

**原因**: NVIDIA Vulkan ICD の Wayland surface サポートが未成熟。

**回避**: Xwayland 経由で動かす (Steam ゲームはデフォルトで Xwayland 経路)。

### 4. nvidia-powerd の SBIOS エラー (Dell 機種特有)

**症状**: journalctl に以下のエラー:
```
nvidia-powerd[NNN]: ERROR! SBIOS support not found for NVPCF GET_SUPPORTED function
nvidia-powerd[NNN]: ERROR! Error in getting the NvPCF static configuration
```

**原因**: Dell の SBIOS が NVPCF (NVIDIA Power Control Framework) の
全機能を実装していない。

**回避**: 実害なし。`nvidia-powerd.service` が即終了するだけで、driver の
基本機能は問題なし。気になる場合はサービスを止める:
```sh
sudo systemctl disable nvidia-powerd
```

## KWin / Plasma 側

### 1. KWin が dGPU を primary にできない (MUXless)

**症状**: `KWIN_DRM_DEVICES` で NVIDIA を指定しても、KWin が起動できない。

**原因**: dGPU に CRTC/connector がない (MUXless ハードウェア制約)。

**回避**: ソフトウェアでは解決不能。BIOS に Discrete Mode があれば有効化、
または Optimus を諦める。

### 2. マルチGPU で secondary GPU の表示がぎこちない

**症状**: USB-C ドック等で外部モニタに dGPU 経由で出力するとカクつく。

**原因**: KWin の cross-GPU compositing 経路が成熟していない。

**回避**: 外部モニタも iGPU 経由で接続するか、X11 セッション (KWin X11) を
使う。

### 3. KWin Vulkan backend が NVIDIA で起動失敗

**症状**: kwinrc で Backend=Vulkan にすると compositor が起動しない。

**原因**: KWin の Vulkan backend は NVIDIA proprietary では未対応に近い。

**回避**: `[Compositing] Backend=OpenGL` に戻す。

### 4. Cursor のスムーズ移動が時々途切れる

**症状**: マウスカーソルが急にカクつく。

**原因**: NVIDIA driver と KWin の cursor plane 連携の不具合 (バージョン依存)。

**回避**: Plasma System Settings → 仮想デスクトップ → Animations を最低限に
切る。

## Chromium / Electron 側

### 1. Wayland ozone での GPU process 連続クラッシュ

**症状**: `--ozone-platform=wayland` で起動するとクラッシュ → blocklist 入り。

**回避**: `--ozone-platform=x11` で Xwayland 経由。
[詳細](/troubleshooting/dma-buf-failure/)

### 2. ANGLE Vulkan backend が動かない

**症状**: `--use-angle=vulkan` で `Vulkan: Disabled` のまま。

**原因**: Chromium のANGLE Vulkan は Wayland session で安定動作しない。

**回避**: `--use-angle=gl` を使う (本サイトの Chrome レシピ)。

### 3. WebGPU が Software になる

**症状**: WebGPU が SwiftShader (CPU) で動く。

**原因**: 適切な Vulkan ICD が選択されていない。

**回避**: `chrome://gpu` の Dawn Info セクションで `OpenGLES backend - ANGLE
(NVIDIA, ...)` が出ていれば WebGPU は実は ANGLE-on-OpenGL で動いている。
表記上 SoftwareRenderer に見えても、実際は OpenGL で動作。

### 4. Snap 版 Chromium で env vars が届かない

**症状**: snap install したアプリで wrapper の env vars が effect しない。

**原因**: snap の strict confinement で env がフィルタされる。

**回避**: deb 版を使う。または `--devmode` snap (セキュリティ低下)。

## Mesa 側

### 1. Wayland 上での glamor pixmap accel が NVIDIA と相性悪い

**症状**: Xwayland 上で複雑なシーンを描画するとティアリング。

**回避**: Xwayland に `-dumb_buffer` フラグを渡す方法があるが SDDM 経由の
受け渡しが面倒。基本的には実害少ないので無視。

### 2. Intel ANV (Vulkan) と NVIDIA で Vulkan ICD 競合

**症状**: Vulkan アプリが両方の GPU を Vulkan device として列挙、選択間違い。

**回避**: `__VK_LAYER_NV_optimus=NVIDIA_only` で NVIDIA を排他選択。

## ハードウェア固有の問題

### Dell G3 15 3500 / G7 / Alienware 系

- SBIOS の NVPCF 未実装 (上述)
- Hot-plug DisplayPort (USB-C) で dGPU が即起動して電力消費増。
  USB-C を抜いた直後数秒は P0 で張り付くことがある。

### Lenovo Legion 5 (MUX 付きモデル)

- BIOS で "Hybrid Graphics" / "Discrete Graphics" の切替メニューがある。
  Discrete にすれば本サイトの「MUXless だから KWin が dGPU で動かない」制約を
  回避可能。
- Linux 用にハイブリッドツール `legion-linux` がある。

### ASUS ROG Zephyrus

- SuperNova ハードウェア MUX を持つモデルあり。
- `asusctl` で MUX 状態を制御できる場合あり。

### MSI / HP Pavilion Gaming

- 多くは MUXless。BIOS update でも改善しない。
- 諦めて per-app offload で運用。

## 関連 Issue Tracker

| プロジェクト | URL |
| --- | --- |
| KDE Bugs | https://bugs.kde.org/ (検索: "wayland nvidia", "kwin nvidia") |
| Chromium | https://issues.chromium.org/ (検索: "wayland nvidia ozone") |
| Mesa | https://gitlab.freedesktop.org/mesa/mesa/-/issues |
| Wayland | https://gitlab.freedesktop.org/wayland/wayland/-/issues |
| NVIDIA Linux Forum | https://forums.developer.nvidia.com/c/gpu-graphics/linux/ |
| Ubuntu Launchpad | https://bugs.launchpad.net/ubuntu (パッケージ名で検索) |

問題に遭遇したら、まずここで既存報告を確認するのが基本。

## まとめ

「Wayland × NVIDIA は不安定」という総論的な印象は半分は本当ですが、

- ハードウェア起因 (MUXless で compositor を移せない)
- ドライバ起因 (dma-buf interop)
- 設定起因 (ozone wayland 強制)

など層が異なるので、症状ごとに切り分けが必要。本サイトのケーススタディと
このページを照らし合わせれば、ほぼ既知パターンに帰着できます。

---

**前**: [dma-buf failure](/troubleshooting/dma-buf-failure/) /
**次**: [Reference - 環境変数一覧](/reference/env-vars/)
