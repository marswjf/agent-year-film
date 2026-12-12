// 导出速度的分项测量：同一段帧，分别只绘制、绘制加读回、逐帧往返调用、再加上传，看时间花在哪一步。
// 用法：node tools/probe_speed.mjs [起始帧] [帧数] [--layout portrait] [--gpu d3d11|swiftshader|default]
import { launchBrowser } from './browser.mjs';
import { startServer } from './server.mjs';

const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const nums = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const from = +(nums[0] ?? 3000), n = +(nums[1] ?? 30), V = opt('layout') === 'portrait';
const sinks = new Map([['0', async () => {}]]); // 上传的帧直接丢掉，不编码
const server = await startServer(sinks);
const browser = await launchBrowser(opt('gpu', 'd3d11'));
const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('页面错误', e));
await page.goto(`http://127.0.0.1:${server.address().port}/year.html?render${V ? '&layout=portrait' : ''}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
const ms = (a) => (a / n).toFixed(0) + ' 毫秒/帧';

// 1. 一次调用里连续绘制 n 帧（不读回）
let r = await page.evaluate(([a, k]) => { const c = document.querySelector('canvas'), x = c.getContext('2d'); const t = performance.now(); for (let i = a; i < a + k; i++) { window.__draw(i / 30); x.getImageData(0, 0, 1, 1); } return performance.now() - t; }, [from, n]).catch(() => null);
console.log('只绘制（页面内连续）', r == null ? '页面没有 __draw，跳过' : ms(r));
// 2. 一次调用里连续绘制加整帧读回
r = await page.evaluate(([a, k]) => { const c = document.querySelector('canvas'), x = c.getContext('2d'); const t = performance.now(); for (let i = a; i < a + k; i++) { window.__draw(i / 30); x.getImageData(0, 0, c.width, c.height); } return performance.now() - t; }, [from, n]).catch(() => null);
console.log('绘制加读回（页面内连续）', r == null ? '跳过' : ms(r));
// 3. 逐帧往返：每帧一次 evaluate，不上传
let t = Date.now();
for (let i = from; i < from + n; i++) await page.evaluate((k) => { const c = document.querySelector('canvas'); window.__draw(k / 30); c.getContext('2d').getImageData(0, 0, c.width, c.height); return 1; }, i).catch(() => null);
console.log('绘制加读回（逐帧往返）', ms(Date.now() - t));
// 4. 现在的导出方式：逐帧往返 + 上传
t = Date.now();
for (let i = from; i < from + n; i++) await page.evaluate(([k, u]) => window.renderFrame(k, u), [i, '/frame?w=0']);
await page.evaluate(() => window.flushFrames && window.flushFrames());
console.log('导出方式（逐帧往返加上传）', ms(Date.now() - t));
await browser.close(); server.close();
