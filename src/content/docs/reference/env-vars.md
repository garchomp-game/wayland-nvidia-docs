---
title: 環境変数リファレンス
description: NVIDIA / Mesa / KWin / Chromium / Vulkan で使う主要環境変数の一覧と意味
---

GPU まわりで頻繁に使う環境変数のリファレンス。

## NVIDIA driver 系

### `__NV_PRIME_RENDER_OFFLOAD`

| 値 | 意味 |
| --- | --- |
| `1` | NVIDIA driver に PRIME offload で初期化させる |
| (未設定 or 0) | 通常起動 (offload しない) |

最重要。`__GLX_VENDOR_LIBRARY_NAME=nvidia` と組み合わせて使う。

### `__NV_PRIME_RENDER_OFFLOAD_PROVIDER`

| 値 | 意味 |
| --- | --- |
| `NVIDIA-G0` | GPU 0 を使う |
| `NVIDIA-G1` | GPU 1 を使う (複数 dGPU 環境用) |

複数の NVIDIA GPU がある場合のみ意味あり。普通は省略可。

### `__NV_DISABLE_EXPLICIT_SYNC`

| 値 | 意味 |
| --- | --- |
| `1` | explicit sync 機能を無効化 |

Wayland explicit sync (linux-explicit-synchronization-v1) で問題が出る
場合の切り分け用。

### `__GL_DEBUG`

| 値 | 意味 |
| --- | --- |
| `1` | NVIDIA OpenGL の debug 出力を stderr に流す |

何か怪しいときに付ける。出力量多い。

### `__GL_SYNC_TO_VBLANK`

| 値 | 意味 |
| --- | --- |
| `0` | Vsync 無効 (tearing 許可) |
| `1` | Vsync 有効 (デフォルト) |

ゲームで FPS を下げないために 0 にすることがある。

### `__GL_THREADED_OPTIMIZATIONS`

| 値 | 意味 |
| --- | --- |
| `0` | スレッド最適化無効 |
| `1` | スレッド最適化有効 (古いドライバで auto detect) |

特定アプリで描画が崩れる場合に試す。

### `__GL_MaxFramesAllowed`

| 値 | 意味 |
| --- | --- |
| `1`-`4` | render queue の最大フレーム数。低いほど遅延小、高いほど smooth |

ゲームでマウス遅延を減らしたい時に `1` (Reflex 相当)。

### `NVreg_*` (modprobe 経由)

カーネルモジュールパラメータ。/etc/modprobe.d/ 経由で設定。

| 名前 | 意味 |
| --- | --- |
| `NVreg_PreserveVideoMemoryAllocations` | suspend/resume での VRAM 保全 (推奨: 1) |
| `NVreg_TemporaryFilePath` | suspend 時の VRAM 退避先 |
| `NVreg_DynamicPowerManagement` | runtime PM (`0x00`=disable, `0x02`=fine grained) |
| `NVreg_EnableGpuFirmware` | GSP firmware の有効化 (Turing+) |

## GLVND 系

### `__GLX_VENDOR_LIBRARY_NAME`

| 値 | 意味 |
| --- | --- |
| `nvidia` | GLX のベンダーに NVIDIA を強制 |
| `mesa` | GLX のベンダーに Mesa を強制 |

### `__EGL_VENDOR_LIBRARY_FILENAMES`

カンマや `:` で区切って ICD の JSON マニフェストを列挙。

```sh
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json:/usr/share/glvnd/egl_vendor.d/50_mesa.json
```

## Vulkan 系

### `VK_ICD_FILENAMES` (deprecated, でも有効)

```sh
VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/nvidia_icd.json
```

### `VK_LOADER_DRIVERS_SELECT` (新)

Vulkan 1.3.232 以降の Loader で。glob パターンで ICD を選択。

```sh
VK_LOADER_DRIVERS_SELECT="nvidia*"      # NVIDIA のみ
VK_LOADER_DRIVERS_SELECT="intel*"       # Intel のみ
VK_LOADER_DRIVERS_SELECT="*"            # 全部
```

### `VK_LOADER_DRIVERS_DISABLE`

```sh
VK_LOADER_DRIVERS_DISABLE="lvp*"        # lavapipe (CPU Vulkan) を除外
```

### `__VK_LAYER_NV_optimus`

| 値 | 意味 |
| --- | --- |
| `NVIDIA_only` | NVIDIA Vulkan ICD だけが GPU 列挙 (iGPU を見えなくする) |

### `VK_INSTANCE_LAYERS` / `VK_LAYER_PATH`

Vulkan validation layer や RenderDoc layer を強制する場合。普段は不要。

## Wayland / EGL 系

### `WAYLAND_DISPLAY`

```sh
echo $WAYLAND_DISPLAY    # wayland-0 が出れば Wayland セッション
```

### `XDG_SESSION_TYPE`

| 値 | 意味 |
| --- | --- |
| `wayland` | Wayland セッション |
| `x11` | X11 セッション |
| `tty` | TTY only |

### `WAYLAND_DEBUG`

| 値 | 意味 |
| --- | --- |
| `1` | wayland protocol 全メッセージを stderr にダンプ (重い) |

### `EGL_PLATFORM`

| 値 | 意味 |
| --- | --- |
| `gbm` | GBM platform を強制 |
| `wayland` | Wayland platform を強制 |
| `x11` | X11 platform を強制 |

通常 アプリが自動選択。

### `GBM_BACKEND`

| 値 | 意味 |
| --- | --- |
| `nvidia-drm` | GBM の backend に NVIDIA 提供のものを使う |
| `dri` | Mesa の DRI backend (デフォルト) |

NVIDIA GBM を強制する場合に。実用上ほぼ自動選択で OK。

## KWin 系

| 環境変数 | 意味 |
| --- | --- |
| `KWIN_DRM_DEVICES` | DRM デバイスの優先順位 (`/dev/dri/cardN:cardM`) |
| `KWIN_DRM_USE_MODIFIERS=0` | format modifier を使わず linear のみ |
| `KWIN_DRM_NO_AMS=1` | atomic mode setting 無効化 |
| `KWIN_DRM_NO_DMABUF_FEEDBACK=1` | dmabuf feedback プロトコル無効化 |
| `KWIN_USE_LEGACY_FENCING=1` | implicit sync に戻す |
| `KWIN_FORCE_SOFTWARE_RENDERING=1` | QPainter backend に強制 |
| `KWIN_OPENGL_INTERFACE` | `egl` (デフォルト) または `glx` |

## Chromium 系 (env として渡せるもの)

Chromium はほぼコマンドライン引数で制御するが、env も少し:

| 環境変数 | 意味 |
| --- | --- |
| `CHROMIUM_USER_FLAGS` | (一部 distro で) 起動フラグを ENV で渡す |
| `MOZ_ENABLE_WAYLAND` | Firefox の Wayland 有効化 (Firefox 用) |
| `OBS_USE_EGL=1` | OBS で EGL 経路を強制 |

## Mesa 系

### `MESA_LOADER_DRIVER_OVERRIDE`

| 値 | 意味 |
| --- | --- |
| `iris` | Intel iris driver |
| `i965` | 旧 Intel driver |
| `radeonsi` | AMD |
| `zink` | Vulkan-on-anything |

### `MESA_GL_VERSION_OVERRIDE`

`4.6` 等で GL バージョン強制。古いアプリが新 GL を要求して落ちる時。

### `MESA_DEBUG`

| 値 | 意味 |
| --- | --- |
| `1` | 一般 debug 出力 |
| `silent` | warning も出さない |

### `LIBGL_ALWAYS_SOFTWARE`

| 値 | 意味 |
| --- | --- |
| `1` | Mesa を強制的に SwiftShader / llvmpipe で動かす |

iGPU を強制的に CPU レンダにしたい時 (デバッグ用)。

## デフォルトに戻すには

env vars を unset すれば良いだけ:

```sh
unset __NV_PRIME_RENDER_OFFLOAD
unset __GLX_VENDOR_LIBRARY_NAME
# 等
```

または新しい shell を起動。

## チートシート

最も使われる組み合わせ:

```sh
# OpenGL アプリを dGPU で動かす (X11/Xwayland)
__NV_PRIME_RENDER_OFFLOAD=1 \
__GLX_VENDOR_LIBRARY_NAME=nvidia \
  glxgears

# Vulkan アプリを dGPU で動かす
VK_LOADER_DRIVERS_SELECT="nvidia*" \
__VK_LAYER_NV_optimus=NVIDIA_only \
__NV_PRIME_RENDER_OFFLOAD=1 \
  vkcube

# Chrome 系を dGPU で安定動作
__NV_PRIME_RENDER_OFFLOAD=1 \
__GLX_VENDOR_LIBRARY_NAME=nvidia \
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
__VK_LAYER_NV_optimus=NVIDIA_only \
  google-chrome --ozone-platform=x11 --use-angle=gl

# 全部入り (アプリが何を要求するか不明な時)
__NV_PRIME_RENDER_OFFLOAD=1 \
__GLX_VENDOR_LIBRARY_NAME=nvidia \
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
__VK_LAYER_NV_optimus=NVIDIA_only \
VK_LOADER_DRIVERS_SELECT="nvidia*" \
  <app>
```

---

**次**: [Chrome flags リファレンス](/reference/chrome-flags/)
