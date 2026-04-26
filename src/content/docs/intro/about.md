---
title: このサイトについて
description: 本ドキュメントの目的、対象環境、書き方の方針
---

このサイトは、**Kubuntu 26.04 LTS / Plasma 6 / NVIDIA proprietary driver 580 系**
の組み合わせで、Optimus 構成のノートPC上の dGPU をアプリ単位で活用するために
必要な知識と手順を、体系的にまとめたものです。

著者個人の Dell G3 15 3500 を題材としていますが、扱っている内容のほとんどは

- Optimus を採用したあらゆる Linux ノート (Lenovo Legion / ASUS ROG /
  Dell G / Alienware / etc.)
- KDE Plasma 6 を採用した他のディストリビューション (Fedora KDE Spin、
  openSUSE Tumbleweed KDE、Arch + KDE)
- NVIDIA 別の世代 (Pascal 10xx / Turing 16xx-20xx / Ampere 30xx /
  Ada 40xx) と proprietary driver 535 系以降

に同じ枠組みで応用できます。

## 三つの読み方

### 1. 講義として読む（理論派向け）

[Linux Graphics Stack の全体像](/lectures/01-graphics-stack/) から順に読むと、
DRM/KMS、libdrm、Mesa、GLVND、X11/Wayland の関係を頭の中で図にできるように
なります。各章は前の章の知識を前提にしているので、読み順を守るのがおすすめ。

### 2. レシピとして読む（実用派向け）

[診断チェックリスト](/practical/diagnosis/) で自分の環境を把握 → 必要に応じて
[アプリ別ガイド](/apps/chrome/) のレシピを真似る、という流れ。コマンドを
コピペして即動かしたい人向けです。

### 3. 失敗事例として読む（同じハマり方をした人向け）

[ケーススタディ](/case-study/journey/) は、著者が「Kubuntu 24.04 X11 では
動いていた `prime-select nvidia` が 26.04 Wayland で効かない」という現象から
出発し、原因を辿って Chrome を dGPU で動かすところまで到達した実録です。
同じハマり方をしている読者は、ここから読むのが最短距離です。

## 本サイトの三原則

このサイト全体を貫いている原則。本文を読む前に頭に入れておくと迷わない。

### 1. 「Wayland で NVIDIA dGPU を全部動かす」は嘘

正確には、**MUXless Optimus ノートでは KWin Wayland 自体を dGPU 上で
動かすことはハードウェア的にできない**。eDP パネルが iGPU 側にしか
配線されていないからです。

実現可能なのは、

- KWin Wayland はiGPUで動かす（これは変えられない）
- 個別アプリのみ dGPU でレンダリングし、Xwayland か iGPU 経由で表示

という per-app offload の構成だけ。詳しくは
[Optimus と PRIME](/lectures/03-optimus/) を参照。

### 2. システム設定の直接編集は最後の手段

`/etc/X11/xorg.conf` `/etc/modprobe.d/*.conf` `/etc/default/grub` を
直接編集すると、ブートできない / ログインできない状態に陥る危険があります。
本サイトは原則として、

- ユーザー空間 (`~/.local/share/applications/`、`~/.config/`、`~/scripts/`)
- ラッパースクリプト経由

で完結する手順を優先します。`/etc/` を触る必要が出る場合は、
[Safety Practices](/practical/safety/) のリカバリ手順を必ず先に読むこと。

### 3. 検証は数値で行う

「動いている気がする」「速くなった気がする」は信用しない。
[gpu_probe](/tools/gpu-probe/) で power draw を測り、
[/proc/&lt;pid&gt;/maps](/tools/proc-maps/) でロードされている GL ライブラリを
確認し、[chrome://gpu](/tools/chrome-gpu/) で GL_RENDERER 文字列を読む。

## 用語の置き方

本サイトで一貫して使う用語：

| 用語 | 意味 |
| --- | --- |
| **iGPU** | Intel または AMD の統合グラフィックス。Optimusでは scanout 担当 |
| **dGPU** | NVIDIA の独立グラフィックス。Optimus ではレンダリング専門 |
| **MUX** | パネル出力を iGPU/dGPU で切り替える物理スイッチ |
| **MUXless** | MUX が無く、パネルが iGPU に直結しているハイブリッド構成 |
| **scanout** | フレームバッファを画面に出力する最終段の処理 |
| **render** | GPU 上での描画処理。scanout とは独立 |
| **offload** | 描画を別 GPU に肩代わりさせる仕組み |
| **GBM** | Generic Buffer Management。Linux の汎用バッファ確保API |
| **dma-buf** | カーネルレベルのバッファ共有プリミティブ |
| **GLVND** | OpenGL Vendor-Neutral Dispatch。複数GLベンダー共存の仕組み |
| **PRIME** | Linux のハイブリッドGPUオフロード機構の総称 |

## 動作確認済み環境

このサイトの記述は、執筆時点で以下の環境で実機検証されています。

| 項目 | 値 |
| --- | --- |
| ハードウェア | Dell G3 15 3500 |
| CPU | Intel Comet Lake (UHD Graphics CML GT2) |
| dGPU | NVIDIA GeForce GTX 1660 Ti Mobile (Turing) |
| OS | Kubuntu 26.04 LTS "Resolute Raccoon" |
| Kernel | 7.0.0-14-generic |
| Display server | Wayland |
| Compositor | KWin 6.6.4 (Plasma 6.6.4) |
| Display manager | SDDM |
| NVIDIA driver | 580.142 (proprietary) |
| Mesa | 26.0.3-1ubuntu1 |

詳細は [このマシンの諸元](/reference/this-machine/) を参照。
