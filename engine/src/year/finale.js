// 片尾的收场：终端里原有的内容退去，一组大字由乱码拼出来、砸实，下面逐字打出一行；背后是往下流的字符。
// 画在终端内容的离屏画布上（透明底，大小是终端的列数行数乘字格）。每一帧只由影片时间决定。
// 文字来自 text.json 的 terminal.coda.finale：{ big 大字（数字）, tag 大字上方的小字, sub 大字下方的一行，** 包住的部分用强调色, color 主色, pale 浅色 }
import { prog, smooth, mix, clamp, hash, keyTimes, typedCount } from './clock.js';

const HOT0 = '#ff5a3c', PALE0 = '#ffd9cf';
const GLYPHS = '0123456789ABCDEF<>/\\|{}[]=+*#$%&:;'.split('');
// 5×7 的点阵数字
export const FONT = {
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
};

export function makeFinale({ text, S, beat, W = 1920, H = 1080 }) {
  const HOT = text.color || HOT0, PALE = text.pale || PALE0;
  const big = [...String(text.big || '')].filter((c) => FONT[c]);
  // 大字的每一个方块
  const s = Math.min(46, Math.floor((W * 0.78) / (big.length * 5 + (big.length - 1) * 1.25))), gap = s * 1.25;
  const bw = big.length * 5 * s + (big.length - 1) * gap, x0 = (W - bw) / 2, y0 = Math.round(H * 0.278), bh = 7 * s;
  const blocks = [];
  big.forEach((c, d) => FONT[c].split(' ').forEach((row, j) => [...row].forEach((v, i) => {
    if (v === '1') blocks.push({ x: x0 + d * (5 * s + gap) + i * s, y: y0 + j * s, h: hash(d * 91.7 + i * 13.3 + j * 7.9), n: blocks.length });
  })));
  const solid = new Path2D();
  for (const b of blocks) solid.rect(b.x + 2, b.y + 2, s - 4, s - 4);

  // 大字下面的一行：逐字打出来
  const parts = String(text.sub || '').split('**').map((p, i) => ({ chars: [...p], hot: i % 2 === 1 })).filter((p) => p.chars.length);
  const chars = parts.flatMap((p) => p.chars);
  const keys = S.sub && chars.length ? keyTimes(S.sub[0], S.sub[1], chars.length, 7) : [];
  const SUB = '700 58px "Han Demo", "Microsoft YaHei", sans-serif', SP = 16;

  // 往下流的字符。text.rain 给了一组名字（比如这一年用过的模型）时，每一列竖着流一个名字，流完换下一个；没给就是乱码
  const names = (text.rain || []).map((n) => [...String(n)]).filter((n) => n.length);
  function rain(ctx, t, k) {
    ctx.font = '400 26px "Mono Demo", Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const step = 34, rows = Math.ceil(H / step) + 1;
    for (let c = 0; c < Math.ceil(W / step); c++) {
      const v = 7 + 13 * hash(c * 3.7 + 1), span = rows + 26, pos = (t - S.glitch) * v + hash(c * 9.1) * span, head = pos % span;
      const name = names.length ? names[Math.floor(hash(c * 2.9 + Math.floor(pos / span) * 7.3) * names.length)] : null;
      const len = name ? name.length : 7 + Math.floor(hash(c * 5.3 + 2) * 12);
      for (let i = 0; i < len; i++) {
        const r = Math.floor(head) - i;
        if (r < 0 || r >= rows) continue;
        const y = r * step + 14, x = c * step + step / 2;
        // 大字那一带让开
        const mid = y > y0 - 90 && y < y0 + bh + 210 ? 0.3 : 1;
        const ch = name ? name[len - 1 - i] : GLYPHS[Math.floor(hash(c * 17.3 + r * 31.7 + Math.floor(t * 9 + hash(c + r * 3.1) * 9)) * GLYPHS.length)];
        ctx.globalAlpha = k * mid * (i === 0 ? 0.95 : name ? 0.78 * (0.5 + 0.5 * (1 - i / len)) : 0.5 * Math.pow(1 - i / len, 1.3));
        ctx.fillStyle = i === 0 ? PALE : HOT;
        ctx.fillText(ch, x, y);
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(ctx, t) {
    const g = prog(t, S.glitch, S.lock), d = t - S.lock, f = Math.floor(t * 30);
    ctx.save();
    rain(ctx, t, smooth(prog(t, S.glitch, S.lock + 0.4)) * 0.9);

    if (d < 0) {
      // 还没砸实：方块一个个冒出来，里面是跳动的乱码，位置也在抖
      ctx.font = `700 ${Math.round(s * 0.74)}px "Mono Demo", Consolas, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const b of blocks) {
        if (g < b.h * 0.85) continue;
        const jx = (hash(f * 1.3 + b.n * 2.1) - 0.5) * 26 * (1 - g), jy = (hash(f * 2.7 + b.n * 1.7) - 0.5) * 14 * (1 - g);
        const on = hash(f * 0.37 + b.n * 5.9) < 0.25 + 0.5 * g;
        ctx.globalAlpha = on ? 0.5 : 0.9; ctx.fillStyle = HOT;
        if (on) ctx.fillRect(b.x + 2 + jx, b.y + 2 + jy, s - 4, s - 4);
        else ctx.fillText(GLYPHS[Math.floor(hash(f * 3.1 + b.n * 7.3) * GLYPHS.length)], b.x + s / 2 + jx, b.y + s / 2 + jy);
      }
    } else {
      // 砸实：先是白热，再落成红色；之后跟着拍子一明一暗
      const flash = 1 - smooth(prog(d, 0, 0.55)), pulse = Math.exp(-((d % (beat * 2)) / 0.34)), zoom = 1 + 0.07 * Math.pow(1 - clamp(d / 0.22), 3);
      ctx.translate(W / 2, y0 + bh / 2); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -(y0 + bh / 2));
      ctx.shadowColor = HOT; ctx.shadowBlur = 46 + 50 * flash + 26 * pulse;
      ctx.globalAlpha = 0.86 + 0.14 * Math.max(flash, pulse);
      ctx.fillStyle = HOT; ctx.fill(solid);
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
      if (flash > 0.01) { ctx.globalAlpha = flash; ctx.fillStyle = '#ffffff'; ctx.fill(solid); }
      // 一道光从上往下扫过
      const sw = prog(d, 0.25, 1.05);
      if (sw > 0 && sw < 1) {
        ctx.save(); ctx.clip(solid);
        const y = mix(y0 - 80, y0 + bh + 80, sw), gr = ctx.createLinearGradient(0, y - 70, 0, y + 70);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalAlpha = 1; ctx.fillStyle = gr; ctx.fillRect(x0 - 40, y - 70, bw + 80, 140);
        ctx.restore();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      // 上方的小字，两边各一道细线
      const ta = smooth(prog(d, 0.12, 0.5));
      if (text.tag && ta > 0.01) {
        ctx.font = '400 30px "Han Demo", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.letterSpacing = '18px';
        const tw = ctx.measureText(text.tag).width, ty = y0 - 62;
        ctx.globalAlpha = ta * 0.92; ctx.fillStyle = PALE; ctx.fillText(text.tag, W / 2 + 9, ty);
        ctx.globalAlpha = ta * 0.5; ctx.fillStyle = HOT;
        const lw = (bw / 2 - tw / 2 - 30) * ta;
        ctx.fillRect(W / 2 - tw / 2 - 30 - lw, ty - 1, lw, 2); ctx.fillRect(W / 2 + tw / 2 + 30, ty - 1, lw, 2);
        ctx.letterSpacing = '0px';
      }
      // 下方的一行，带光标
      if (chars.length && S.sub) {
        const n = typedCount(keys, t), sy = y0 + bh + 104;
        ctx.font = SUB; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.letterSpacing = SP + 'px';
        const full = ctx.measureText(chars.join('')).width - SP;
        let x = (W - full) / 2, left = n;
        ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 14;
        for (const p of parts) {
          if (left <= 0) break;
          const str = p.chars.slice(0, left).join('');
          left -= p.chars.length;
          ctx.globalAlpha = 1; ctx.fillStyle = p.hot ? HOT : '#ffffff';
          ctx.fillText(str, x, sy);
          x += ctx.measureText(str).width;
        }
        ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.letterSpacing = '0px';
        if (t >= S.sub[0] - 0.3 && (n < chars.length || Math.floor((t - S.sub[1]) / 0.42) % 2 === 0)) { ctx.globalAlpha = 0.95; ctx.fillStyle = PALE; ctx.fillRect(x + 4, sy - 30, 26, 58); }
      }
    }
    // 扫描线：每四个像素擦掉一条
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 0.2; ctx.fillStyle = '#000';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
    ctx.restore();
  }
  return { draw, keys, chars };
}
