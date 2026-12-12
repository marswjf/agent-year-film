// 启动本机的 Chrome 或 Edge（不下载浏览器）。依赖从构建目录加载。
import path from 'node:path';
import { createRequire } from 'node:module';
import { BUILD } from './paths.mjs';

export { BUILD };
const require = createRequire(path.join(BUILD, 'package.json'));

const FLAGS = {
  // Windows：ANGLE 走 D3D11，关掉帧率限制
  d3d11: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
  // 软件渲染兜底
  swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  default: ['--disable-gpu-vsync', '--disable-frame-rate-limit'],
};

export async function launchBrowser(mode = process.platform === 'win32' ? 'd3d11' : 'default') {
  let chromium;
  try { ({ chromium } = require('playwright-core')); } catch { throw new Error('没有找到 playwright-core，先运行 node tools/setup.mjs'); }
  const args = FLAGS[mode] ?? FLAGS.default;
  let last;
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel, headless: true, args }); } catch (e) { last = e; }
  }
  throw last;
}
