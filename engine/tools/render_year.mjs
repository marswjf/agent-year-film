// 年度短片的导出：本机浏览器无头逐帧绘制 → RGBA 经本地 HTTP 交给 ffmpeg。
//
//   node tools/render_year.mjs --stills 2,9,15.5      按秒出定格图 → work/year_stills/
//   node tools/render_year.mjs --keys                  导出键盘声时刻表 → work/year_keys.json（混音脚本读它）
//   node tools/render_year.mjs                         全片画面 → out/year_video.mp4（没有声音，声音由 build_year_audio.py 合成后再封装）
//   参数：--from --to（帧号）--name --preset（x264 预设，默认 fast）--layout portrait（竖版 1080×1920）
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { launchBrowser, BUILD } from './browser.mjs';
import { frameReceiver, startServer } from './server.mjs';

const args = {};
process.argv.slice(2).forEach((a, i, arr) => { if (a.startsWith('--')) args[a.slice(2)] = arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true; });
const V = args.layout === 'portrait'; // 竖版：1080×1920，文件名带 _v
const W = V ? 1080 : 1920, H = V ? 1920 : 1080, FPS = 30;
const OUT = path.join(BUILD, 'out'), WORK = path.join(BUILD, 'work');
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(WORK, { recursive: true });

const sinks = new Map();
const server = await startServer(sinks);
const browser = await launchBrowser('d3d11');
const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
let failed = null;
page.on('pageerror', (e) => { console.error('页面错误', e); failed = e; });
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('Failed to load resource')) console.log(`[页面] ${m.text()}`); }); // 可选字体文件不存在时的 404 不算错
await page.goto(`http://127.0.0.1:${server.address().port}/year.html?render${V ? '&layout=portrait' : ''}`);
for (let k = 0; k < 240 && !failed; k++) {
  if (await page.evaluate(() => window.__ready === true)) break;
  await new Promise((r) => setTimeout(r, 250));
}
if (failed) throw failed;
const FRAMES = await page.evaluate(() => window.__frames);
console.log(`全片 ${FRAMES} 帧，${(FRAMES / FPS).toFixed(1)} 秒`);

if (args.keys) {
  const keys = await page.evaluate(() => ({ keys: window.__keys, marks: window.__marks, sfx: window.__sfx || [] }));
  fs.writeFileSync(path.join(WORK, 'year_keys.json'), JSON.stringify(keys));
  console.log(`键盘声 ${keys.keys.length} 下 → ${path.join(WORK, 'year_keys.json')}`);
} else if (args.stills) {
  const dir = path.join(WORK, V ? 'year_stills_v' : 'year_stills');
  fs.mkdirSync(dir, { recursive: true });
  for (const t of String(args.stills).split(',').map(Number)) {
    const url = await page.evaluate((x) => window.renderStill(x), t);
    if (failed) throw failed;
    fs.writeFileSync(path.join(dir, `t${t.toFixed(2).padStart(6, '0')}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`定格图 → ${dir}`);
} else {
  const from = +(args.from ?? 0), to = +(args.to ?? FRAMES);
  const out = path.join(OUT, `${args.name ?? (V ? 'year_v_video' : 'year_video')}.mp4`);
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', String(args.preset ?? 'fast'), '-crf', '16', '-profile:v', 'high',
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((r) => ff.on('close', r));
  const receiver = frameReceiver(from, to, W * H * 4, buf =>
    new Promise((resolve, reject) => ff.stdin.write(buf, err => err ? reject(err) : resolve())));
  sinks.set('0', receiver.accept);
  await page.exposeFunction('sendFrameDirect', (i, data) => receiver.accept(Buffer.from(data, 'base64'), i));
  const t0 = Date.now();
  for (let i = from; i < to; i++) {
    const tm = await page.evaluate(([k, u]) => window.renderFrame(k, u), [i, '/frame?w=0']);
    if (failed) throw failed;
    if ((i - from) % 150 === 0 || i === to - 1) console.log(`${i - from + 1}/${to - from} 帧  ${((Date.now() - t0) / 1000 / (i - from + 1)).toFixed(2)} 秒/帧  [绘制 ${tm[0].toFixed(0)} 读回 ${tm[1].toFixed(0)} 等上一帧传完 ${tm[2].toFixed(0)} 毫秒]`);
  }
  await page.evaluate(() => window.flushFrames()); // 最后一帧传完再关编码器
  ff.stdin.end();
  receiver.verify();
  if (await done !== 0) throw new Error('编码失败');
  console.log(`成片 → ${out}`);
}
await browser.close();
server.close();
