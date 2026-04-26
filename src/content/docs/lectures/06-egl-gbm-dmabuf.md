---
title: "講義 06: EGL / GBM / dma-buf"
description: Wayland コンポジタとアプリ間でゼロコピーバッファを共有する仕組み。NVIDIA EGL で起こりがちな相互運用性の罠
---

Wayland 時代の core 技術がこの三つ。**EGL** は GL API とネイティブウィンドウ系
の橋渡し、**GBM** は Linux の汎用バッファ確保 API、**dma-buf** はカーネル
レベルのバッファ共有プリミティブ。

「Chrome の GPU process が `eglCreateImage 0x3004 (EGL_BAD_PARAMETER)` で
落ちる」という現象を本当に理解するには、この三つの関係を押さえる必要が
あります。

## EGL — GL とウィンドウ系の橋

OpenGL/GLES/Vulkan は描画命令を扱うが、その結果を画面のどこに出すか・
どう surface を確保するかは管轄外。それを担うのが **EGL**。

```c
// 典型的な EGL 初期化フロー
EGLDisplay dpy = eglGetPlatformDisplay(EGL_PLATFORM_GBM_KHR, gbm_dev, NULL);
eglInitialize(dpy, &major, &minor);
EGLConfig cfg = chooseConfig(dpy);
EGLContext ctx = eglCreateContext(dpy, cfg, NULL, attribs);
EGLSurface sfc = eglCreateWindowSurface(dpy, cfg, native_window, NULL);
eglMakeCurrent(dpy, sfc, sfc, ctx);
// ここから glDraw* など使える
eglSwapBuffers(dpy, sfc);  // 結果を表示
```

EGL の **platform** には複数の選択肢があり、X11/Wayland/GBM/Surfaceless
などから一つを選ぶ。Wayland 環境で最も多用される組み合わせ:

| Platform | アプリ | compositor |
| --- | --- | --- |
| `EGL_PLATFORM_WAYLAND_KHR` | Wayland native アプリ (Chromium with `--ozone-platform=wayland`, Firefox, GTK4 アプリ) | Wayland surface に直接 attach |
| `EGL_PLATFORM_X11_KHR` | X11 native アプリ (Chromium with `--ozone-platform=x11`, GIMP) | Xwayland 経由 |
| `EGL_PLATFORM_GBM_KHR` | compositor 自身 (KWin、mutter) | DRM device 上で直接 |

## GBM — Generic Buffer Management

EGL platform = GBM のとき、バッファ確保には libgbm を使います。

```c
gbm_device *dev = gbm_create_device(drm_fd);   // /dev/dri/cardN を開いた fd
gbm_bo *bo = gbm_bo_create_with_modifiers(
  dev, width, height, format,
  modifiers, n_modifiers
);
int fd = gbm_bo_get_fd(bo);   // dma-buf として export
```

`gbm_bo_create_with_modifiers()` の **modifier** が肝心。GPU はバッファを
線形 (linear) に並べると遅いので、tiling や圧縮を加えた format を使います。
modifier はその tiling/圧縮の種類を識別する 64bit 値で、

- `DRM_FORMAT_MOD_LINEAR` (0x00): 線形
- `I915_FORMAT_MOD_X_TILED`: Intel X-tile
- `I915_FORMAT_MOD_Y_TILED`: Intel Y-tile
- `I915_FORMAT_MOD_4_TILED`: Intel Tiger Lake 以降の 4-tile
- `DRM_FORMAT_MOD_NVIDIA_BLOCK_LINEAR_2D(...)`: NVIDIA の block-linear

など、GPU ごとに固有のフォーマットがあります。

**modifier negotiation の問題**:

アプリ (たとえば Chrome) が dGPU 上でバッファを作るとき、NVIDIA の
EGL は NVIDIA-specific の modifier を選びがち。ところが compositor (KWin) が
同じバッファを Mesa の EGL でインポートしようとすると、その modifier を
理解できない。

逆もある。compositor が Mesa の linear や I915-tile の modifier で
バッファを公開し、NVIDIA EGL のクライアントがそれを import しようとして失敗。

## dma-buf — カーネルレベルのバッファ共有

dma-buf はカーネル内のメモリ領域を **ファイルディスクリプタ (fd) として
プロセス間共有可能にする** プリミティブ。

```
[Process A]              [Kernel]              [Process B]
gbm_bo_get_fd()    →     dma_buf_fd  ────→    UNIX socket 経由で fd 渡し
                                                   ↓
                                          gbm_import_fd(...) で import
                                                   or
                                          eglCreateImageKHR(EGL_LINUX_DMA_BUF_EXT)
```

Wayland プロトコル `linux_dmabuf_v1` がこの fd 受け渡しを規定しています。
クライアントは:

1. `zwp_linux_dmabuf_v1.create_params` で空の builder を作成
2. `zwp_linux_buffer_params_v1.add` で各 plane の dma-buf fd と stride/offset/modifier を追加
3. `zwp_linux_buffer_params_v1.create_immed` で wl_buffer を作成
4. wl_surface.attach + commit

compositor は受け取った wl_buffer を、

```c
EGLAttribKHR attrs[] = {
  EGL_WIDTH, width,
  EGL_HEIGHT, height,
  EGL_LINUX_DRM_FOURCC_EXT, format,
  EGL_DMA_BUF_PLANE0_FD_EXT, plane0_fd,
  EGL_DMA_BUF_PLANE0_OFFSET_EXT, plane0_offset,
  EGL_DMA_BUF_PLANE0_PITCH_EXT, plane0_pitch,
  EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT, modifier & 0xffffffff,
  EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT, modifier >> 32,
  EGL_NONE
};
EGLImageKHR img = eglCreateImageKHR(dpy, EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, NULL, attrs);
```

で **EGL Image にインポート** し、それを texture や framebuffer として使います。

このとき `eglCreateImage` が **0x3004 (EGL_BAD_PARAMETER)** を返すと、
compositor は composition できず、GPU process は context lost で死にます。

## 実例: 0x3004 が出るとき

ケーススタディで実際に踏んだログ:

```
[ERROR:ui/gl/angle_platform_impl.cc:47]
  ImageEGL.cpp:112 (operator()): eglCreateImage failed with 0x00003004
[ERROR:ui/gl/scoped_egl_image.cc:23]
  Failed to create EGLImage: EGL_SUCCESS
[ERROR:ui/ozone/common/native_pixmap_egl_binding.cc:75]
  Unable to initialize binding from pixmap
[ERROR:gpu/command_buffer/service/shared_image/ozone_image_backing.cc:315]
  OzoneImageBacking::ProduceSkiaGanesh failed to create GL representation
[ERROR:components/viz/service/gl/exit_code.cc:13]
  Restarting GPU process due to unrecoverable error. Context was lost.
GpuProcessHost: The GPU process exited with code 8704.
```

経路:

1. Chrome (GPU process) が `--ozone-platform=wayland` で起動
2. Chrome が ANGLE 経由で NVIDIA EGL を選択 (offload env)
3. Chrome が KWin から渡された dma-buf を EGLImage として import しようとする
4. その dma-buf は **KWin が iGPU 上で確保した、Mesa の I915 modifier 付き** バッファ
5. NVIDIA EGL は I915 modifier を解釈できない → `EGL_BAD_PARAMETER`
6. GPU process がクラッシュ
7. Chrome が GPU process を再起動 → 同じエラーで再びクラッシュ
8. 3 回繰り返したところで Chrome が `Disabled Features: all` 状態に固定

これが Wayland × NVIDIA proprietary の代表的な詰みパターンです。

## 回避策

### 短期: Xwayland に逃がす

`--ozone-platform=x11` で Chrome を Xwayland 経由にすると、

- Chrome は X11 の GLX 経路を使う
- バッファ確保は Xwayland 内部の Mesa が行う
- compositor (KWin) には Mesa が確保したバッファだけが渡る
- modifier 互換性が保たれる

これがケーススタディの「動いた」状態。

### 中期: GBM / EGL の interop 改善を待つ

NVIDIA は 555 以降、Wayland 周りの dma-buf interop を継続的に改善しており、
**Explicit Sync** (KWin 6.x で要求される) もサポートしました。
今後さらに改善されれば、ozone Wayland でも安定する見込みはあります。

### 長期: open kernel modules + nvidia-vaapi-driver

Turing 以降のハードであれば `nvidia-driver-580-open` に切り替え、
`libnvidia-vaapi-driver` を導入することで、Mesa の VA-API 経路から NVDEC を
呼べるようになります。これにより video decode 周りの dma-buf 問題が
緩和されます (要動作検証)。

## 実装上の注意

### dma-buf fd lifetime

dma-buf fd は close すると参照カウントが減り、最後の参照が消えると
バッファがカーネルから解放されます。compositor 側で EGLImage 化した後に
fd を close するのは正しい挙動 (GL ドライバが内部で参照を保持する)。

### Explicit sync (linux-explicit-synchronization-v1)

dma-buf を渡すときに、まだ GPU が描画中だと表示がティアリングする。
これを防ぐため、dma-buf に「fence」(同期プリミティブ) を付けて
「描画完了まで待ってから使え」と compositor に伝えるのが
explicit sync。KWin 6.4 以降と NVIDIA driver 555 以降で対応。

### atomic KMS

compositor が KMS を使うとき、複数 plane のフリップを一発の atomic 操作で
行う API。tearing-free presentation の前提。KWin Wayland はこれを使用。

---

**前章**: [05 GLVND](/lectures/05-glvnd/) /
**次章**: [07 Compositor (KWin Wayland) の内部](/lectures/07-compositor-internals/)
