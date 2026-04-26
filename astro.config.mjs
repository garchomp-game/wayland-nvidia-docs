// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: 'Wayland × NVIDIA',
			description: 'Kubuntu 26.04 / Plasma 6 / NVIDIA proprietary 環境で Optimus dGPU を実用稼働させるための包括的ドキュメント',
			defaultLocale: 'root',
			locales: {
				root: { label: '日本語', lang: 'ja' },
			},
			social: [
				{ icon: 'github', label: 'GitHub', href: 'https://github.com/withastro/starlight' },
			],
			sidebar: [
				{
					label: 'はじめに',
					items: [
						{ label: 'このサイトについて', slug: 'intro/about' },
					],
				},
				{
					label: '講義 (理論編)',
					collapsed: false,
					items: [
						{ label: '01 Linux Graphics Stack', slug: 'lectures/01-graphics-stack' },
						{ label: '02 X11 と Wayland の違い', slug: 'lectures/02-x11-vs-wayland' },
						{ label: '03 Optimus と PRIME', slug: 'lectures/03-optimus' },
						{ label: '04 NVIDIA driver の構造', slug: 'lectures/04-nvidia-driver' },
						{ label: '05 GLVND', slug: 'lectures/05-glvnd' },
						{ label: '06 EGL / GBM / dma-buf', slug: 'lectures/06-egl-gbm-dmabuf' },
						{ label: '07 KWin compositor の内部', slug: 'lectures/07-compositor-internals' },
					],
				},
				{
					label: '実践',
					collapsed: false,
					items: [
						{ label: '診断チェックリスト', slug: 'practical/diagnosis' },
						{ label: 'Safety Practices', slug: 'practical/safety' },
						{ label: 'prime-select の正体', slug: 'practical/prime-select' },
						{ label: 'per-app offload セットアップ', slug: 'practical/per-app-offload' },
						{ label: '.desktop オーバーライド', slug: 'practical/desktop-overrides' },
					],
				},
				{
					label: '検証ツール',
					items: [
						{ label: 'gpu_probe.sh', slug: 'tools/gpu-probe' },
						{ label: '/proc/<pid>/maps', slug: 'tools/proc-maps' },
						{ label: 'chrome://gpu の読み方', slug: 'tools/chrome-gpu' },
					],
				},
				{
					label: 'アプリ別ガイド',
					collapsed: false,
					items: [
						{ label: 'Google Chrome / Chromium', slug: 'apps/chrome' },
						{ label: 'Electron アプリ', slug: 'apps/electron' },
						{ label: 'Steam とゲーム', slug: 'apps/steam' },
						{ label: 'Blender', slug: 'apps/blender' },
						{ label: 'OBS Studio', slug: 'apps/obs' },
					],
				},
				{
					label: 'トラブルシューティング',
					collapsed: false,
					items: [
						{ label: '黒画面からの復旧', slug: 'troubleshooting/black-screen-recovery' },
						{ label: 'GPU process crash limit', slug: 'troubleshooting/gpu-process-crash' },
						{ label: 'dma-buf import failure', slug: 'troubleshooting/dma-buf-failure' },
						{ label: 'IME (fcitx5) が Xwayland で効かない', slug: 'troubleshooting/ime-broken-on-xwayland' },
						{ label: '既知の問題リスト', slug: 'troubleshooting/known-issues' },
					],
				},
				{
					label: 'リファレンス',
					items: [
						{ label: '環境変数', slug: 'reference/env-vars' },
						{ label: 'Chrome flags', slug: 'reference/chrome-flags' },
						{ label: 'カーネルパラメータ', slug: 'reference/kernel-params' },
						{ label: 'このマシンの諸元', slug: 'reference/this-machine' },
					],
				},
				{
					label: 'ケーススタディ',
					items: [
						{ label: 'Chrome dGPU化までの記録', slug: 'case-study/journey' },
					],
				},
			],
		}),
	],
});
