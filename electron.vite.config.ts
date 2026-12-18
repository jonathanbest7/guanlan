import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import type { Plugin } from 'vite';

const BASE_POLICY =
  "default-src 'self'; img-src 'self' data: https:; media-src 'self' blob:; worker-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'";

// 拉流线路会从 https 节点再跳到 http 的边缘 IP，所以连接目标两种协议都要放行；
// 开发服务器会往页面里注入内联的热更新脚本并连 WebSocket，打包后不需要放开
const policy = (serve: boolean): string =>
  `${BASE_POLICY}; script-src 'self'${serve ? " 'unsafe-inline'" : ''}; ` +
  `connect-src 'self' https: http:${serve ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`;

const contentSecurityPolicy: Plugin = {
  name: 'guanlan:content-security-policy',
  transformIndexHtml(_html, context) {
    return [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy(context.server !== undefined) },
        injectTo: 'head-prepend',
      },
    ];
  },
};

export default defineConfig({
  main: {},
  // 整个包是 ESM，但沙箱里的 preload 只能以 CommonJS 加载，这里固定按 CJS 打包
  preload: {
    build: { rollupOptions: { output: { format: 'cjs' } } },
  },
  renderer: {
    root: resolve('src/renderer'),
    build: {
      rollupOptions: {
        input: resolve('src/renderer/index.html'),
      },
    },
    plugins: [react(), tailwind(), contentSecurityPolicy],
  },
});
