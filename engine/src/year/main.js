// 年度短片的入口。
//   year.html            预览：空格播放或暂停，左右键跳 2 秒（按住 Shift 跳 10 秒），带配乐
//   year.html?t=12.5     定格在第 12.5 秒
//   year.html?render     供 tools/render_year.mjs 逐帧导出
import { makeClock, clamp } from './clock.js';
import { makeTerminal } from './terminal_scenes.js';
import { setGrid } from './term.js';
import { makeWindow } from './window.js';

const q = new URLSearchParams(location.search);
// 版式：默认横版 1920×1080；year.html?layout=portrait 是竖版 1080×1920，文字、时间表、数据和横版是同一份
const portrait = q.get('layout') === 'portrait';
const W = portrait ? 1080 : 1920, H = portrait ? 1920 : 1080, FPS = 30;
const json = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const [script, text0, an, data] = await Promise.all(['design/year/script.json', 'design/year/text.json', 'data/music_analysis.json', 'data/year.json'].map(json));
// 文字里的 {tokens} 换成全年用量的亿数，数字只在数据里有一份
const text = JSON.parse(JSON.stringify(text0).replaceAll('{tokens}', String(+(data.tokens_total / 1e8).toFixed(1))));
await Promise.all([
  document.fonts.load('29px "Mono Demo"', 'a'), document.fonts.load('700 29px "Mono Demo"', 'a'),
  document.fonts.load('28px "Han Demo"', '字'), document.fonts.load('700 28px "Han Demo"', '字'),
  document.fonts.load('700 46px "Mono Demo"', '0'),
]).catch(() => {});

const clock = makeClock(an);
const layout = (portrait && script.window_v) || script.window;
if (portrait) {
  const rows = script.window_v?.status_rows;
  setGrid(60, rows ? 27 + rows.length : 33);
  text.terminal.statusRows = rows;
  Object.assign(text.terminal.steps, text.terminal.steps_v);
  Object.assign(script.opening, script.opening_v);
  Object.assign(text.captions, text.captions_v);
}
const term = makeTerminal(script, text, clock, data && data.projects);
const space = await import('./space.js').then((m) => m.makeSpace({ script, text, clock, data, W, H }));
const win = makeWindow({ script, text, term, W, H, seeds: space.seeds, clock, entryAngle:space.story.entryAngle });

const canvas = document.getElementById('c');
canvas.width = W; canvas.height = H;
if (portrait) canvas.style.cssText = 'display:block;margin:auto;height:100vh;width:56.25vh;max-width:100vw';
const ctx = canvas.getContext('2d');
const duration = clock.at(script.end);
const S = term.S;

// 断电：整幅画面先压成一条亮线，亮线再收成一个点，点慢慢灭掉。d 是断电后过了多少秒
const buf = document.createElement('canvas'); buf.width = W; buf.height = H;
const bctx = buf.getContext('2d');
function powerOff(d) {
  bctx.globalCompositeOperation = 'copy'; bctx.drawImage(canvas, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const a = clamp(d / 0.13), b = clamp((d - 0.13) / 0.17), c = clamp((d - 0.3) / 0.5);
  if (c <= 0) {
    const h = Math.max(3, H * Math.pow(1 - a, 2.4)), w = Math.max(10, W * Math.pow(1 - b, 2.2));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(buf, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.pow(a, 3) * 0.95; ctx.fillStyle = '#ffffff'; ctx.fillRect((W - w) / 2, (H - h) / 2, w, h);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(205,225,255,${0.6 * a * a})`); g.addColorStop(0.35, `rgba(190,215,255,${0.22 * a * a})`); g.addColorStop(1, 'rgba(190,215,255,0)');
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(w / 2 + 150, 80); ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, 7); ctx.fill(); ctx.restore();
  } else {
    const k = Math.pow(1 - c, 1.6), r = 6 + 70 * k;
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, r);
    g.addColorStop(0, `rgba(255,255,255,${k})`); g.addColorStop(0.18, `rgba(215,230,255,${0.6 * k})`); g.addColorStop(1, 'rgba(160,190,255,0)');
    ctx.fillStyle = g; ctx.fillRect(W / 2 - r, H / 2 - r, r * 2, r * 2);
    ctx.globalAlpha = 0.8 * k; ctx.fillStyle = '#ffffff'; ctx.fillRect(W / 2 - 90 * k, H / 2 - 0.8, 180 * k, 1.6);
  }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}

function draw(t) {
  if ((text.terminal.cover || text.terminal.cover_v) && layout.cover_exit && t < 2 / FPS) t = 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (t >= S.black) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return; }
  space.draw(ctx, t); // 星空一直在：开场和尾声时是窗口后面的桌面
  win.draw(ctx, t);
  if (t >= S.off) powerOff(t - S.off);
}

window.__frames = Math.round(duration * FPS);
window.__keys = term.keys;
// 音效的时刻表：立项、并入、加速、爆发
window.__sfx = space.story.fx.filter((f) => ['merge', 'shock', 'nova', 'gather'].includes(f.type) || (f.type === 'flare' && f.born)).map((f) => ({ t: f.t, t1: f.t1, kind: f.type === 'flare' ? (f.k >= 5 ? 'impact' : 'born') : f.type, k: f.k ?? 1, small: !!f.small }));
window.__marks = { bloom: S.bloom, dissolve: S.dissolve, rewind: script.opening.rewind.map(clock.at), coda: S.fade[0], black: S.black, duration };
// 片尾的声音：数字滚动、干扰、大字砸实、断电
if (/\[\[/.test(JSON.stringify(text.terminal.coda.summary))) window.__marks.roll = [S.summary[Math.min(1, S.summary.length - 1)], S.rollTo];
if (S.lock < S.off) Object.assign(window.__marks, { glitch: S.glitch, lock: S.lock, bursts: (script.coda.finale.bursts || []).map(([a, len]) => [S.lock + a, len]) });
if (S.off < S.black) window.__marks.off = S.off;
window.renderStill = (t) => { draw(t); return canvas.toDataURL('image/png'); };
window.__draw = draw; // 测速脚本 tools/probe_speed.mjs 用
// 导出：画完一帧读回像素，等上一帧传完（保证顺序）就发出这一帧，不等它传完就返回，
// 这样下一帧的绘制和这一帧的上传同时进行。全部画完后调用 flushFrames 等最后一帧传完。
// 像素先包成 Blob 再上传：直接传 Uint8ClampedArray，Chrome 传 8 MB 要七八百毫秒，包成 Blob 只要几十毫秒
let uploading = Promise.resolve();
async function sendFrame(i, url, bytes) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, { method: 'POST', headers: { 'X-Frame': String(i) },
        body: new Blob([bytes]), signal: AbortSignal.timeout(12000) });
      await response.text();
    } catch (err) {
      if (attempt >= 1 && window.sendFrameDirect) {
        // 浏览器本地请求连续失败时，通过自动化通道传递同一份无损像素和帧号。
        console.warn('第 ' + i + ' 帧改用备用通道：' + err.message);
        const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let encoded;
        if (view.toBase64) encoded=view.toBase64();
        else {
          const parts=[];
          for(let p=0;p<view.length;p+=24576) parts.push(btoa(String.fromCharCode(...view.subarray(p,p+24576))));
          encoded=parts.join('');
        }
        return window.sendFrameDirect(i,encoded);
      }
      if (attempt >= 3) throw new Error('第 ' + i + ' 帧传送失败：' + err.message);
      console.warn('重传第 ' + i + ' 帧，原因：' + err.message);
      await new Promise(resolve => setTimeout(resolve, 150 * 2 ** attempt));
      continue;
    }
    if (!response.ok) throw new Error('第 ' + i + ' 帧被拒绝：' + response.status);
    return;
  }
}
window.renderFrame = async (i, url) => {
  const t0 = performance.now();
  draw(i / FPS);
  const t1 = performance.now();
  const img = ctx.getImageData(0, 0, W, H);
  const t2 = performance.now();
  await uploading;
  const t3 = performance.now();
  uploading = sendFrame(i, url, img.data);
  uploading.catch(() => {}); // 下一帧或最后的 flushFrames 会等待原任务并报告异常
  return [t1 - t0, t2 - t1, t3 - t2];
};
window.flushFrames = () => uploading;

if (q.has('t')) draw(+q.get('t'));
else if (!q.has('render')) {
  // 预览：用 Web Audio 播放，可以任意跳转
  const bar = document.getElementById('bar');
  bar.hidden = false;
  const ac = new AudioContext();
  const src = q.get('audio') || '/build/out/year_audio.wav';
  let buf = await fetch(src).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).catch(() => fetch(script.music).then((r) => r.arrayBuffer())).then((b) => ac.decodeAudioData(b)).catch(() => null);
  let node = null, pos = +(q.get('from') || 0), startedAt = 0, playing = false;
  const now = () => (playing ? pos + ac.currentTime - startedAt : pos);
  const stop = () => { if (node) { node.onended = null; node.stop(); node = null; } };
  const play = () => { stop(); if (buf) { node = ac.createBufferSource(); node.buffer = buf; node.connect(ac.destination); node.start(0, Math.min(pos, buf.duration - 0.01)); } startedAt = ac.currentTime; playing = true; ac.resume(); };
  const pause = () => { pos = now(); playing = false; stop(); };
  const seek = (t) => { pos = Math.max(0, Math.min(duration - 0.05, t)); if (playing) play(); };
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') { playing ? pause() : play(); e.preventDefault(); }
    if (e.code === 'ArrowRight') seek(now() + (e.shiftKey ? 10 : 2));
    if (e.code === 'ArrowLeft') seek(now() - (e.shiftKey ? 10 : 2));
    if (e.code === 'Home') seek(0);
  });
  canvas.addEventListener('click', () => (playing ? pause() : play()));
  const loop = () => {
    let t = now();
    if (t >= duration) { pause(); pos = 0; t = 0; }
    draw(t);
    const beats = (t - an.phase) / an.beat_sec;
    bar.textContent = `${t.toFixed(2)} 秒　小节 ${Math.floor(beats / 4)}:${(beats % 4 + 1).toFixed(1)}　${playing ? '播放中' : '已暂停（空格播放，左右键跳转）'}`;
    requestAnimationFrame(loop);
  };
  loop();
}
window.__ready = true;
