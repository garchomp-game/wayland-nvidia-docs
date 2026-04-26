---
title: "講義 05: GLVND — Vendor-Neutral GL Dispatch"
description: 複数のGLベンダー (Mesa + NVIDIA) が同居する仕組み。__GLX_VENDOR_LIBRARY_NAME と __EGL_VENDOR_LIBRARY_FILENAMES の正体
---

「Mesa の libGL と NVIDIA の libGL が同じシステムに同居していて、どちらが
ロードされるかをアプリ単位で切り替えられる」という現代 Linux の挙動を
支えているのが **GLVND** (GL Vendor-Neutral Dispatch) です。

この章を理解すると、`__NV_PRIME_RENDER_OFFLOAD=1` が単独で何をしている
のかが腑に落ち、`__GLX_VENDOR_LIBRARY_NAME` と `__EGL_VENDOR_LIBRARY_FILENAMES` の
役割の違いも明確になります。

## なぜ GLVND が必要か

GLVND が無かった時代、Linux に NVIDIA proprietary を入れると、`/usr/lib`
にある `libGL.so.1` を NVIDIA 製で **置き換える** 必要がありました。
これは Mesa を使う他のアプリ (`mesa-utils` の `glxinfo` など) を壊し、
パッケージマネージャの dpkg-divert などで凌いでいました。

```
[before GLVND]
/usr/lib/libGL.so.1  →  Mesa or NVIDIA, どちらか一方しか入れられない
```

GLVND 導入後:

```
[after GLVND]
/usr/lib/libGL.so.1                  ← ベンダ非依存ディスパッチャ (GLVND 提供)
/usr/lib/libGLX.so.0                 ← GLX 用ディスパッチャ
/usr/lib/libGLX_mesa.so.0            ← Mesa 実装 (GLX 用)
/usr/lib/libGLX_nvidia.so.580.142    ← NVIDIA 実装 (GLX 用)
/usr/lib/libEGL.so.1                 ← EGL ディスパッチャ
/usr/lib/libEGL_mesa.so.0            ← Mesa 実装 (EGL 用)
/usr/lib/libEGL_nvidia.so.580.142    ← NVIDIA 実装 (EGL 用)
```

`libGL.so.1` は GLVND が提供する**シン**な dispatch table で、
実際の関数呼び出しは `libGLX_*` や `libEGL_*` のベンダーライブラリに
転送されます。

## ディスパッチの仕組み

`glDrawArrays()` をアプリが呼んだ時の流れ。

```
app
  ↓ glDrawArrays(GL_TRIANGLES, 0, 3)
libGL.so.1 (GLVND)
  ↓ 現在の context に対応する dispatch table を index
libGLdispatch.so.0
  ↓ dispatch[N] = NVIDIA's glDrawArrays implementation
libGLX_nvidia.so.580.142
  ↓ ioctl(/dev/nvidia0, ...)
[kernel]
[GPU]
```

context 作成時 (`glXMakeCurrent`) に、GLVND は **どのベンダーの context が
カレントになるか** を判断し、対応する dispatch table を current にセットします。
以降の `gl*` 呼び出しはすべてそのベンダーの実装に飛びます。

これにより、**同じプロセス内で Mesa context と NVIDIA context を混在** させ、
context 切り替えごとに dispatch table を入れ替える、というアクロバットも
原理的には可能です (実用例は少ないが)。

## GLX のベンダー選択

GLX は X11 の OpenGL 拡張。GLVND が GLX dispatcher を起動すると、
**vendor 選択ロジック** が走ります。

### 選択ルール (優先度高い順)

1. 環境変数 `__GLX_VENDOR_LIBRARY_NAME` が指定されていればそれを使う
2. X server の `glx` ドライバ情報から判断 (X server が使っているドライバに
   合わせる)
3. `/usr/share/glvnd/glx_vendor.d/*.json` の登録から推測
4. fallback で Mesa

NVIDIA を強制したい場合:

```sh
$ __GLX_VENDOR_LIBRARY_NAME=nvidia glxinfo -B | grep "OpenGL renderer"
OpenGL renderer string: NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2
```

これに `__NV_PRIME_RENDER_OFFLOAD=1` を組み合わせると、PRIME offload で
dGPU を起こす。

```sh
$ __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia glxinfo -B
OpenGL vendor: NVIDIA Corporation
OpenGL renderer: NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2
```

## EGL のベンダー選択

EGL の場合は GLX とは別のメカニズム。`/usr/share/glvnd/egl_vendor.d/`
ディレクトリ内の JSON マニフェストで ICD (Installable Client Driver) を
登録します。

```sh
$ ls /usr/share/glvnd/egl_vendor.d/
10_nvidia.json
50_mesa.json

$ cat /usr/share/glvnd/egl_vendor.d/10_nvidia.json
{
    "file_format_version" : "1.0.0",
    "ICD" : {
        "library_path" : "libEGL_nvidia.so.0"
    }
}

$ cat /usr/share/glvnd/egl_vendor.d/50_mesa.json
{
    "file_format_version" : "1.0.0",
    "ICD" : {
        "library_path" : "libEGL_mesa.so.0"
    }
}
```

ファイル名のプレフィクス数字 (`10_`, `50_`) でロード順序を制御。
NVIDIA のほうが優先されます。

EGL の場合、`eglQueryDevicesEXT` で GPU を列挙し、アプリが `eglGetPlatformDisplay()`
で一つを選ぶ、という API があるため、GLX のような単純な「環境変数で
ベンダー選択」だけでは済まない場合があります。

### EGL ベンダーの強制 (環境変数)

`__EGL_VENDOR_LIBRARY_FILENAMES` で**JSON ファイルのフルパスを指定**すれば、
そのベンダーのみが ICD として登録されます。

```sh
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json   ./your-egl-app
```

これは NVIDIA だけを ICD 候補にする、という意味。Mesa を含めたい場合は
`:` で繋ぐ:

```sh
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json:/usr/share/glvnd/egl_vendor.d/50_mesa.json
```

## Vulkan のベンダー選択

Vulkan は GLVND の管轄外で、独自のローダー (`libvulkan.so.1`) を持ちます。

```
/usr/share/vulkan/icd.d/
├── nvidia_icd.json          ← NVIDIA
├── intel_icd.x86_64.json    ← Mesa Intel
├── radeon_icd.x86_64.json   ← Mesa AMD
└── lvp_icd.x86_64.json      ← Mesa lavapipe (CPU)
```

選択方法:

```sh
# NVIDIA のみ
VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/nvidia_icd.json   vkcube

# 新形式 (Vulkan 1.3.232 以降)
VK_LOADER_DRIVERS_SELECT="nvidia*"   vkcube
```

NVIDIA proprietary は `__VK_LAYER_NV_optimus=NVIDIA_only` という Vulkan
レイヤーも提供していて、これを設定すると NVIDIA Vulkan ICD が iGPU の
Vulkan device を列挙しなくなります (Optimus 専用).

## __NV_PRIME_RENDER_OFFLOAD の正体

ベンダー選択とは別の働きをします。これは **NVIDIA driver 専用**の環境変数で、

- このプロセスは PRIME offload で動かす意図がある
- `glXChooseFBConfig` などで GPU を列挙するときに dGPU を選ぶ
- レンダリング後の swap で iGPU 側にコピーする経路を有効化

NVIDIA Wayland & X11 driver の両方で認識されます。
**ベンダー選択 (`__GLX_VENDOR_LIBRARY_NAME=nvidia`) と組み合わせて**
初めて意味を持ちます (片方だけだと、GLVND が違うベンダーをロードする
可能性がある)。

## 実用上のチェックリスト

ベンダー選択を確実に NVIDIA にしたい場合の最小セット:

```sh
# OpenGL via X11 / Xwayland
__GLX_VENDOR_LIBRARY_NAME=nvidia
__NV_PRIME_RENDER_OFFLOAD=1

# OpenGL via EGL on Wayland
__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json
__NV_PRIME_RENDER_OFFLOAD=1

# Vulkan
VK_LOADER_DRIVERS_SELECT="nvidia*"
__VK_LAYER_NV_optimus=NVIDIA_only
__NV_PRIME_RENDER_OFFLOAD=1
```

本サイトの Chrome wrapper は GLX / EGL / Vulkan の三系統を全部設定して
います。アプリがどの API を叩くかは事前に分からないので、保険として
全部入れる方針。

```sh
# ~/scripts/chrome-dgpu (抜粋)
exec env \
  __NV_PRIME_RENDER_OFFLOAD=1 \
  __GLX_VENDOR_LIBRARY_NAME=nvidia \
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  __VK_LAYER_NV_optimus=NVIDIA_only \
  /usr/bin/google-chrome-stable \
    --ozone-platform=x11 \
    --use-angle=gl \
    "$@"
```

## デバッグ TIPs

### どのベンダーがロードされたか確認

```sh
# 起動中アプリの場合
$ cat /proc/<pid>/maps | grep -E "libGLX_|libEGL_"
.../libGLX_nvidia.so.580.142    ← NVIDIA path
# or
.../libGLX_mesa.so.0.0.0        ← Mesa path
```

### EGL device 列挙

```sh
$ eglinfo | head -50    # ICD ごとの EGL display 情報を表示
GBM platform:
EGL vendor string: NVIDIA
EGL version string: 1.5
...
```

### GLX 情報

```sh
# 通常起動 (Mesa)
$ glxinfo -B
OpenGL renderer string: Mesa Intel(R) UHD Graphics (CML GT2)

# offload 強制 (NVIDIA)
$ __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia glxinfo -B
OpenGL renderer string: NVIDIA GeForce GTX 1660 Ti/PCIe/SSE2
```

---

**前章**: [04 NVIDIA ドライバの構造](/lectures/04-nvidia-driver/) /
**次章**: [06 EGL / GBM / dma-buf](/lectures/06-egl-gbm-dmabuf/)
