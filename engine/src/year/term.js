// 终端的格子模型和绘制。一格一个字符，中文占两格；方块、制表线、状态栏箭头这些拼接字符用几何图形画，
// 不依赖字体，放大后也不出缝。颜色取自本机 Claude Code 2.1.340 的真实输出（design/terminal-ref/）。
export let COLS = 110, ROWS = 30; // 终端的列数和行数。竖版用窄窗口，由 setGrid 改
export const CW = 17, CH = 35, OX = 25, OY = 15, FS = 29;
export function setGrid(cols, rows) { COLS = cols; ROWS = rows; }

export const C = {
  bg: '#0c0c0c', fg: '#cccccc', white: '#ffffff', dim: '#a9abae', line: '#81a2be',
  claude: '#d77757', red: '#cc6666', green: '#b5bd68', userBg: '#353940', link: '#b1b9f9',
  cmd: '#f9f1a5', param: '#767676', black: '#000000',
  seg: [['#bf616a', '#eceff4'], ['#ebcb8b', '#2e3440'], ['#5e81ac', '#fdf6e3'], ['#a3be8c', '#2e3440']],
};

export function isWide(cp) {
  return (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6);
}
export const width = (s) => { let n = 0; for (const ch of s) n += isWide(ch.codePointAt(0)) ? 2 : 1; return n; };

export class Grid {
  constructor(rows = ROWS, cols = COLS) { this.n = rows; this.cols = cols; this.rows = Array.from({ length: rows }, () => new Array(cols).fill(null)); this.cursor = null; }
  // 从 (x, y) 起写一段字，返回写完后的列号
  put(x, y, text, st) {
    for (const ch of text) {
      const w = isWide(ch.codePointAt(0)) ? 2 : 1;
      if (x + w > this.cols) break;
      if (y >= 0 && y < this.n) {
        this.rows[y][x] = { ch, w, ...st };
        if (w === 2) this.rows[y][x + 1] = { cont: 1, bg: st && st.bg };
      }
      x += w;
    }
    return x;
  }
  fill(y, x0, x1, bg) { for (let x = x0; x < x1; x++) this.rows[y][x] = { ch: ' ', w: 1, bg }; }
}

const QUAD = { // 四分块：左上 1、右上 2、左下 4、右下 8
  0x2580: 3, 0x2584: 12, 0x2588: 15, 0x258c: 5, 0x2590: 10, 0x2596: 4, 0x2597: 8, 0x2598: 1, 0x2599: 13,
  0x259a: 9, 0x259b: 7, 0x259c: 11, 0x259d: 2, 0x259e: 6, 0x259f: 14,
};
const SYMBOL_FONT = '"Segoe UI Symbol", "Mono Demo", "Segoe UI", sans-serif';

function glyph(ctx, cell, x, y) {
  const cp = cell.ch.codePointAt(0);
  if (cp === 0x20) return;
  const q = QUAD[cp];
  if (q !== undefined) {
    const hw = CW / 2, hh = CH / 2, e = 0.4; // 多画一点，相邻的块之间不留缝
    if (q & 1) ctx.fillRect(x - e, y - e, hw + 2 * e, hh + 2 * e);
    if (q & 2) ctx.fillRect(x + hw - e, y - e, hw + 2 * e, hh + 2 * e);
    if (q & 4) ctx.fillRect(x - e, y + hh - e, hw + 2 * e, hh + 2 * e);
    if (q & 8) ctx.fillRect(x + hw - e, y + hh - e, hw + 2 * e, hh + 2 * e);
    return;
  }
  switch (cp) {
    case 0x2591: { const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.3; ctx.fillRect(x - 0.4, y + 3, CW + 0.8, CH - 6); ctx.globalAlpha = a; return; }
    case 0x2593: { const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.6; ctx.fillRect(x - 0.4, y + 3, CW + 0.8, CH - 6); ctx.globalAlpha = a; return; }
    case 0x258e: ctx.fillRect(x, y - 0.4, CW / 4, CH + 0.8); return;
    case 0x2500: ctx.fillRect(x - 0.4, y + CH / 2 - 0.8, CW + 0.8, 1.6); return;
    case 0xe0b0: ctx.beginPath(); ctx.moveTo(x - 0.4, y - 0.4); ctx.lineTo(x + CW, y + CH / 2); ctx.lineTo(x - 0.4, y + CH + 0.4); ctx.fill(); return;
    case 0xe0b2: ctx.beginPath(); ctx.moveTo(x + CW + 0.4, y - 0.4); ctx.lineTo(x, y + CH / 2); ctx.lineTo(x + CW + 0.4, y + CH + 0.4); ctx.fill(); return;
    case 0x23bf: ctx.fillRect(x + CW * 0.42, y + CH * 0.18, 1.8, CH * 0.44); ctx.fillRect(x + CW * 0.42, y + CH * 0.62 - 1.8, CW * 0.58, 1.8); return;
    case 0x25cf: ctx.beginPath(); ctx.arc(x + CW / 2, y + CH * 0.52, CW * 0.36, 0, 7); ctx.fill(); return;
    case 0x25c9: {
      ctx.beginPath(); ctx.arc(x + CW / 2, y + CH * 0.52, CW * 0.4, 0, 7); ctx.arc(x + CW / 2, y + CH * 0.52, CW * 0.28, 0, 7, true); ctx.fill();
      ctx.beginPath(); ctx.arc(x + CW / 2, y + CH * 0.52, CW * 0.16, 0, 7); ctx.fill(); return;
    }
    case 0x23f5: ctx.beginPath(); ctx.moveTo(x + 2, y + CH * 0.3); ctx.lineTo(x + CW - 2.5, y + CH * 0.52); ctx.lineTo(x + 2, y + CH * 0.74); ctx.fill(); return;
    case 0x276f: { // ❯
      const s = ctx.fillStyle; ctx.strokeStyle = s; ctx.lineWidth = 2.2; ctx.lineJoin = 'miter'; ctx.beginPath();
      ctx.moveTo(x + 3.5, y + CH * 0.3); ctx.lineTo(x + CW - 3.5, y + CH * 0.52); ctx.lineTo(x + 3.5, y + CH * 0.74); ctx.stroke(); return;
    }
    default:
  }
  const bold = cell.b ? '700' : '400';
  if (cell.w === 2) {
    ctx.font = `${bold} ${FS - 1}px "Han Demo", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(cell.ch, x + CW, y + CH * 0.735);
  } else if (cp < 0x2000 || cp === 0x2026) {
    ctx.font = `${bold} ${FS}px "Mono Demo", Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(cell.ch, x, y + CH * 0.735);
  } else {
    ctx.font = `${bold} ${FS - 3}px ${SYMBOL_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(cell.ch + '︎', x + CW / 2, y + CH * 0.72);
  }
}

// 把一张格子画到画布上。view：{ z 放大倍数（以左上角为原点）, alpha 文字不透明度, y0 起始行的像素偏移, clip [起行, 止行) }
export function drawGrid(ctx, grid, view = {}) {
  const { z = 1, alpha = 1, rowAt = 0, shift = 0, clip = null } = view;
  ctx.save();
  ctx.setTransform(z, 0, 0, z, 0, 0);
  if (clip) { ctx.beginPath(); ctx.rect(0, OY + clip[0] * CH, OX * 2 + COLS * CW, (clip[1] - clip[0]) * CH); ctx.clip(); }
  ctx.textBaseline = 'alphabetic';
  // 先画完所有底色再画字，下一行的底色不会盖住上一行方块的边
  for (let r = 0; r < grid.n; r++) {
    const row = grid.rows[r];
    const y = OY + (rowAt + r) * CH - shift;
    if (y < -CH || y > (OY * 2 + ROWS * CH) / z + CH) continue;
    for (let x = 0; x < grid.cols;) {
      const c = row[x];
      if (!c || !c.bg) { x++; continue; }
      let x1 = x + 1;
      while (x1 < grid.cols && row[x1] && row[x1].bg === c.bg) x1++;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.bg;
      ctx.fillRect(OX + x * CW - 0.3, y - 0.3, (x1 - x) * CW + 0.6, CH + 0.6);
      x = x1;
    }
  }
  for (let r = 0; r < grid.n; r++) {
    const row = grid.rows[r];
    const y = OY + (rowAt + r) * CH - shift;
    if (y < -CH || y > (OY * 2 + ROWS * CH) / z + CH) continue;
    for (let x = 0; x < grid.cols; x++) {
      const c = row[x];
      if (!c || c.cont) continue;
      ctx.globalAlpha = alpha * (c.d ? 0.6 : 1) * (c.a ?? 1);
      ctx.fillStyle = c.fg || C.fg;
      glyph(ctx, c, OX + x * CW, y);
      if (c.u) ctx.fillRect(OX + x * CW, y + CH * 0.86, CW * c.w, 1.4);
    }
  }
  if (grid.cursor) {
    const { x, y, kind = 'block', on = true } = grid.cursor;
    if (on) {
      const px = OX + x * CW, py = OY + (rowAt + y) * CH - shift;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = C.fg;
      if (kind === 'bar') ctx.fillRect(px, py + 4, 2.2, CH - 8);
      else {
        ctx.fillRect(px, py + 2, CW, CH - 4);
        const c = grid.rows[y] && grid.rows[y][x];
        if (c && c.ch && c.ch !== ' ') { ctx.fillStyle = C.bg; glyph(ctx, c, px, py); }
      }
    }
  }
  ctx.restore();
}
