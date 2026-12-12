// 按本机 Claude Code 2.1.340 的真实布局拼出终端画面：上方是可滚动的内容（螃蟹、对话），
// 下方九行固定（思考提示、输入框、三行状态栏、权限模式）。文字全部来自 text.json。
import { Grid, COLS, ROWS, C, width } from './term.js';

export const VIEW_ROWS = 21; // 内容区占第 0–20 行
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];

export function pwshGrid(tx, typed, t, entered) {
  const g = new Grid();
  g.put(0, 0, tx.pwsh_banner, { fg: C.fg });
  let x = g.put(0, 2, tx.pwsh_prompt, { fg: C.fg });
  const sp = typed.indexOf(' ');
  x = g.put(x, 2, sp < 0 ? typed : typed.slice(0, sp), { fg: C.cmd });
  if (sp >= 0) x = g.put(x, 2, typed.slice(sp), { fg: C.param });
  g.cursor = entered ? { x: 0, y: 3, kind: 'bar', on: true } : { x, y: 2, kind: 'bar', on: Math.floor(t / 0.53) % 2 === 0 || typed.length > 0 };
  return g;
}

export function headerLines(tx) {
  const h = tx.header, o = { fg: C.claude }, ob = { fg: C.claude, bg: C.black }, d = { fg: C.dim };
  return [
    [],
    [[' ▐', o], ['▛███▛█', ob], ['   '], [h.title, { b: 1, fg: C.white }], [' '], [h.version, d]],
    [['▝▜', o], ['█████', ob], ['█▀', o], ['  '], [h.model, d]],
    [[' ▝▝   ▝▝', o], ['   '], [h.cwd, d]],
    [],
  ];
}
export const userLine = (text) => Object.assign([['❯ ', { fg: C.dim, bg: C.userBg }], [text, { fg: C.white, bg: C.userBg }]], { bg: C.userBg });
export const toolLine = (title, state, t) => [['●', { fg: state === 'done' ? C.green : C.dim, a: state === 'done' || Math.floor(t / 0.42) % 2 === 0 ? 1 : 0.15 }], [' ' + title, { b: 1, fg: C.white }]];
export const resultLine = (text, first = true) => [[(first ? '  ⎿  ' : '     ') + text, { fg: C.dim }]];
// 「**粗体**」只认这一种标记
export function sayLine(text, shown, bullet = true) {
  const segs = [[bullet ? '●' : ' ', { fg: C.white }], [' ']];
  let left = shown;
  text.split('**').forEach((part, i) => {
    if (left <= 0 || !part) return;
    const cut = [...part].slice(0, left).join('');
    left -= [...part].length;
    segs.push([cut, i % 2 ? { b: 1, fg: C.white } : { fg: C.fg }]);
  });
  return segs;
}
export const plainLen = (text) => [...text.replaceAll('**', '')].length;

function statusRows(g, tx, key, y0) {
  const narrow = COLS < 100, groups = narrow ? [[0, 1], [2, 3]] : [[0, 1, 2, 3]];
  const lines = tx.statusline[key].map((l) => (narrow ? l.map((v) => v.replace(/\[[^\]]*\]\s*/, '')) : l));
  if (narrow && tx.statusRows) {
    const values = lines.flat();
    tx.statusRows.forEach((ids, i) => {
      const cells = ids.map(j => values[j]);
      const room = COLS - 3 - cells.reduce((n, s) => n + width(s) + 1, 0);
      if (room < 0) throw new Error('竖版状态栏超出窗口宽度，请精简字段');
      const pad = Math.min(2, Math.floor(room / cells.length));
      let x = g.put(2, y0 + i, '', { fg: C.seg[ids[0] % 4][0] });
      ids.forEach((j, k) => {
        const [bg, fg] = C.seg[j % 4];
        x = g.put(x, y0 + i, ' '.repeat(Math.min(pad, 1)) + cells[k] + ' '.repeat(Math.max(0, pad - 1)), { fg, bg });
        x = g.put(x, y0 + i, '', { fg: bg, bg: C.seg[ids[k + 1] % 4]?.[0] });
      });
    });
    return;
  }
  const w = [0, 1, 2, 3].map((j) => Math.max(...lines.map((l) => width(l[j]))));
  lines.forEach((l, i) => groups.forEach((js, r) => {
    const y = y0 + i * groups.length + r;
    let x = g.put(2, y, '', { fg: C.seg[js[0]][0] });
    js.forEach((j, n) => {
      const [bg, fg] = C.seg[j];
      x = g.put(x, y, ' ' + l[j] + ' '.repeat(w[j] - width(l[j]) + 1), { fg, bg });
      x = g.put(x, y, '', { fg: bg, bg: n < js.length - 1 ? C.seg[js[n + 1]][0] : undefined });
    });
  }));
}

// st：{ lines 内容行, scroll 向上滚过的行数（小数）, input, bash, busy: {secs, tokens} | null, idleHint, status: 键名 | null, t }
export function claudeGrids(tx, st) {
  const top = new Grid(Math.max(st.lines.length, 1));
  st.lines.forEach((segs, y) => {
    if (segs.bg) top.fill(y, 0, COLS, segs.bg);
    let x = 0;
    for (const [text, style] of segs) x = top.put(x, y, text, style || { fg: C.fg });
  });
  const bot = new Grid(ROWS);
  const lineCol = st.bash ? C.red : C.line;
  if (st.busy) {
    let x = bot.put(0, 21, SPIN[Math.floor(st.t / 0.12) % SPIN.length], { fg: C.line });
    x = bot.put(x + 1, 21, tx.spinner_verb + ' ', { fg: C.line });
    if (st.busy.secs >= 1) bot.put(x, 21, COLS < 100 ? `(${st.busy.secs}s · ↓ ${st.busy.tokens} tokens)` : `(${st.busy.secs}s · ↓ ${st.busy.tokens} tokens · ${tx.spinner_tail})`, { fg: C.dim }); // 窄窗口放不下后半句
  } else if (st.idleHint) bot.put(COLS - 2 - width(tx.effort_hint), 22, tx.effort_hint, { fg: C.dim });
  bot.put(0, 23, '─'.repeat(COLS), { fg: lineCol });
  bot.put(0, 25, '─'.repeat(COLS), { fg: lineCol });
  let x = bot.put(0, 24, st.bash ? '! ' : '❯ ', { fg: st.bash ? C.red : st.busy ? C.dim : C.fg });
  if (st.input) x = bot.put(x, 24, st.input, { fg: C.fg });
  else if (!st.busy && st.idleHint) bot.put(x, 24, tx.placeholder, { fg: C.fg, d: 1 });
  bot.cursor = { x, y: 24, kind: 'block', on: true };
  if (st.status) statusRows(bot, tx, st.status, 26);
  x = bot.put(2, ROWS - 1, tx.mode, { fg: C.red });
  bot.put(x, ROWS - 1, tx.mode_hint + (st.busy && COLS >= 100 ? tx.busy_hint : ''), { fg: C.dim });
  // 内容超过可视行数时贴底显示
  const over = Math.max(0, st.lines.length - VIEW_ROWS);
  return { top, bot, scroll: st.scroll ?? over };
}
