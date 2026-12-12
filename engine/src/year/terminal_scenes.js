// 开场和尾声两段终端：给定影片时间，算出这一刻终端里该有什么，再画出来。不保留帧间状态。
import { pwshGrid, claudeGrids, headerLines, userLine, toolLine, resultLine, sayLine, plainLen, VIEW_ROWS } from './claude_ui.js';
import { drawGrid, C, CH, CW, OX, OY, COLS, ROWS, isWide } from './term.js';
import { keyTimes, typedCount, prog, smooth, mix, clamp, hash } from './clock.js';
import { makeFinale, FONT } from './finale.js';

const BASH = '#b294bb';
const fmtTok = (n) => (n < 1000 ? String(Math.round(n)) : (n / 1000).toFixed(1) + 'k');

export function makeTerminal(script, text, clock, projects) {
  const tx = text.terminal, o = script.opening, cd = script.coda, at = clock.at;
  const cmd = [...tx.command], ask = [...tx.ask], ls = [...('!' + tx.coda.ls)], cp = [...tx.coda.compact];
  const K = {
    cmd: keyTimes(at(o.type_cmd[0]), at(o.type_cmd[1]), cmd.length, 1),
    ask: keyTimes(at(o.type_ask[0]), at(o.type_ask[1]), ask.length, 2),
    ls: keyTimes(at(cd.type_ls[0]), at(cd.type_ls[1]), ls.length, 3),
    cp: keyTimes(at(cd.type_compact[0]), at(cd.type_compact[1]), cp.length, 4),
  };
  const S = {
    enterCmd: at(o.enter_cmd), ui: at(o.ui), status: at(o.statusline), enterAsk: at(o.enter_ask),
    dissolve: at(o.dissolve), bloom: at(o.bloom),
    steps: o.steps.map((s) => ({ ...s, a: at(s.start ?? s.from), b: at(s.done ?? s.to) })),
    zoom: o.zoom.map(([t, z]) => [at(t), z]),
    fade: cd.fade_in.map(at), enterLs: at(cd.enter_ls), scroll: cd.scroll.map(at), enterCp: at(cd.enter_compact),
    compacting: at(cd.compacting), summary: cd.summary.map(at), blink: cd.blink.map(at), black: at(cd.black),
  };
  // 交接结果里的数字滚到位的时刻；最后一行逐字出现到什么时候
  S.rollTo = cd.roll_to ? at(cd.roll_to) : S.summary[Math.min(1, S.summary.length - 1)] + 1;
  S.lastTo = cd.last_typed_to ? at(cd.last_typed_to) : null;
  // 收场：干扰 → 大字砸出来 → 断电。script.json 里没写 finale 和 off 时，这一段不出现，到 black 直接切黑
  const fin = cd.finale && tx.coda.finale ? cd.finale : null;
  S.glitch = fin ? at(fin.glitch) : Infinity; S.lock = fin ? at(fin.lock) : Infinity;
  S.sub = fin && fin.sub ? fin.sub.map(at) : null;
  S.enter = fin && fin.enter ? at(fin.enter) : null; // 敲回车进入收场的时刻
  S.off = cd.off ? at(cd.off) : S.black;
  if (cd.off) S.black = S.off + 0.82;
  const finale = fin ? makeFinale({ text: tx.coda.finale, S, beat: clock.beat, W: OX * 2 + COLS * CW, H: OY * 2 + ROWS * CH }) : null;
  // 画面干扰的强度（0 没有），window.js 按它把窗口里的内容错位、分色
  const glitchAt = (t) => {
    if (!fin || t < S.glitch || t >= S.black) return 0;
    if (t < S.lock) return 0.3 + 0.7 * prog(t, S.glitch, S.lock);
    const d = t - S.lock;
    if (d < 0.1) return 0.7 * (1 - d / 0.1);
    for (const [a, len, k] of fin.bursts || []) if (d >= a && d < a + len) return k;
    return t >= S.off - 0.1 ? 0.55 : 0;
  };
  const firstDone = Math.min(...S.steps.filter((s) => s.kind === 'tool').map((s) => s.b));

  function transcript(t) {
    const lines = [userLine(tx.ask), []];
    for (const s of S.steps) {
      if (t < s.a) break;
      if (s.kind === 'tool') {
        const [title, result] = tx.steps[s.key];
        lines.push(toolLine(title, t >= s.b ? 'done' : 'run', t - s.a));
        if (t >= s.b) result.split('\n').forEach((line, i) => lines.push(resultLine(line, i === 0)));
        lines.push([]);
      } else {
        const full = tx.steps[s.key];
        const first = s.key === 'say1';
        if (!first) lines.pop(); // 第二句紧接在第一句下面，中间不空行
        lines.push(sayLine(full, Math.round(plainLen(full) * prog(t, s.a, s.b)), first));
        lines.push([]);
      }
    }
    return lines;
  }
  const zoomAt = (t) => {
    const z = S.zoom;
    if (t <= z[0][0]) return z[0][1];
    for (let i = 1; i < z.length; i++) if (t <= z[i][0]) return mix(z[i - 1][1], z[i][1], smooth(prog(t, z[i - 1][0], z[i][0])));
    return z[z.length - 1][1];
  };

  // 开场。alpha 由调用方给（字符化成光粒时淡出）
  function drawOpening(ctx, t, alpha = 1) {
    if (t < S.ui) {
      const n = typedCount(K.cmd, t);
      drawGrid(ctx, pwshGrid(tx, cmd.slice(0, n).join(''), t, t >= S.enterCmd), { alpha });
      return;
    }
    const asked = t >= S.enterAsk;
    const lines = headerLines(tx).concat(asked ? transcript(t) : []);
    const secs = t - S.enterAsk;
    const { top, bot, scroll } = claudeGrids(tx, {
      lines, t, input: asked ? '' : ask.slice(0, typedCount(K.ask, t)).join(''), idleHint: !asked,
      busy: asked ? { secs: Math.floor(secs), tokens: fmtTok(18 + secs * secs * 26) } : null,
      status: t >= S.status ? (t >= firstDone ? 'busy' : 'idle') : null,
    });
    const z = 1; // 镜头推近时放大的是整个窗口（window.js 用 zoomAt），窗口里的内容不单独放大
    drawGrid(ctx, top, { z, alpha, shift: scroll * CH, clip: [0, VIEW_ROWS] });
    drawGrid(ctx, bot, { z, alpha });
  }

  // 尾声：同一个会话，接着输入 ! ls -1tr 和 /compact
  const names = projects && projects.length ? projects : [{ name: 'project-one', domain: 'work' }, { name: 'project-two', domain: 'home' }];
  const POW = 1.7;
  // 光点的位置。text.json 的 terminal.coda.dots 写了数字（比如年份）时，光点拼成这组数字，多出来的散在周围；没写就排成几列
  const Q = names.map((_, i) => [OX + (COLS - 30 + (i % 5) * 5.5) * CW, OY + (1.6 + Math.floor(i / 5) * 1.12) * CH, 1]);
  const spare = []; let cloud = null;
  { const ds = [...String(tx.coda.dots || '')].filter((c) => FONT[c]);
    if (ds.length) {
      const narrow = COLS < 100, U = 30, GAP = 1.4, wu = ds.length * 5 + (ds.length - 1) * GAP, cells = [];
      // 宽窗口：数字在内容区的右上角。窄窗口里没有空位，数字悬在窗口上方
      const x0 = narrow ? (OX * 2 + COLS * CW - wu * U) / 2 : OX + COLS * CW - 46 - wu * U, y0 = narrow ? -7 * U - 130 : OY + 1.3 * CH;
      ds.forEach((c, d) => FONT[c].split(' ').forEach((row, j) => [...row].forEach((v, i) => { if (v === '1') cells.push([x0 + (d * (5 + GAP) + i + 0.5) * U, y0 + (j + 0.5) * U, hash(d * 37.1 + i * 11.3 + j * 5.9)]); })));
      cells.sort((a, b) => a[2] - b[2]);
      names.forEach((_, i) => { Q[i] = i < cells.length ? [cells[i][0], cells[i][1], 1] : [x0 - 50 + hash(i * 3.1) * (wu * U + 100), y0 - 26 + hash(i * 5.7) * (7 * U + 70), 0.5]; });
      for (let i = names.length; i < cells.length; i++) spare.push(cells[i]);
      cloud = [x0, y0, wu * U, 7 * U];
    } }
  const listed = (t) => names.length * Math.pow(prog(t, S.scroll[0], S.scroll[1]), POW); // 越滚越快，两秒多刷满全屏
  // 交接结果的一行。「[[161]]」是滚动到位的数字，「**」包住的是加粗的重点；最后一行可以逐字出现
  function summaryLine(s, i, t) {
    const last = i === tx.coda.summary.length - 1 && S.lastTo;
    let left = last ? Math.round(plainLen(s.replace(/\[\[|\]\]/g, '')) * prog(t, S.summary[i], S.lastTo)) : Infinity;
    const u = prog(t, S.summary[i], S.rollTo), segs = [[i === 0 ? '  ⎿  ' : '     ', { fg: C.dim }]];
    let bold = false;
    for (const part of s.split(/(\[\[[\d,.]+\]\]|\*\*)/)) {
      if (!part) continue;
      if (part === '**') { bold = !bold; continue; }
      const m = /^\[\[([\d,.]+)\]\]$/.exec(part);
      let str = part, st = bold ? { b: 1, fg: C.white } : { fg: C.dim };
      if (m) {
        const n = +m[1].replaceAll(',', ''), dec = (m[1].split('.')[1] || '').length, v = n * (1 - Math.pow(1 - u, 3));
        str = m[1].includes(',') ? Math.round(v).toLocaleString('en-US') : v.toFixed(dec);
        st = { b: 1, fg: u < 1 ? C.cmd : C.white };
      }
      if (left <= 0) break;
      const cut = [...str].slice(0, left).join('');
      left -= [...str].length;
      segs.push([cut, st]);
    }
    if (last && S.enter != null && t >= S.enter && t < S.enter + 0.16) for (const g of segs) g[1] = { ...g[1], fg: C.bg, bg: C.fg }; // 回车按下：这一行反白闪一下
    return segs;
  }

  function drawCoda(ctx, t) {
    const open = 1; // 窗口怎么进场由 window.js 管
    if (t >= S.black) return;
    const alpha = fin ? 1 - smooth(prog(t, S.glitch, mix(S.glitch, S.lock, 0.8))) : 1; // 收场时终端里原有的内容退去
    ctx.save();
    if (open < 1) { ctx.beginPath(); ctx.rect(0, 540 * (1 - open), 1920, 1080 * open); ctx.clip(); ctx.fillStyle = C.bg; ctx.fillRect(0, 0, 1920, 1080); }
    const lines = headerLines(tx).concat(transcript(1e9));
    let input = '', bash = false, busy = null, lsRow = -1, histEnd = -1;
    if (t < S.enterLs) {
      const n = typedCount(K.ls, t);
      bash = n > 0;
      input = ls.slice(1, n).join('');
    } else {
      lsRow = lines.length;
      lines.push(Object.assign([['! ', { fg: BASH, bg: C.userBg }], [tx.coda.ls, { fg: C.white, bg: C.userBg }]], { bg: C.userBg }));
      const n = listed(t), shown = Math.min(names.length, Math.ceil(n));
      for (let i = 0; i < shown; i++) {
        const p = names[i];
        const fg = p.domain === 'home' ? C.claude : p.domain === 'work' ? C.line : C.dim;
        lines.push([[i === 0 ? '  ⎿  ' : '     ', { fg: C.dim }], [p.name, { fg, a: i === shown - 1 ? clamp(n - i, 0.25, 1) : 1 }]]);
      }
      if (t >= S.scroll[1]) lines.push([]);
      if (t < S.enterCp) input = cp.slice(0, typedCount(K.cp, t)).join('');
      else {
        histEnd = lines.length;
        lines.push(userLine(tx.coda.compact), []);
        if (t >= S.compacting) {
          const done = t >= S.summary[0];
          lines.push(toolLine(tx.coda.compacting, done ? 'done' : 'run', t - S.compacting));
          tx.coda.summary.forEach((s, i) => { if (t >= S.summary[i]) lines.push(summaryLine(s, i, t)); });
          busy = done ? null : { secs: Math.floor(t - S.enterCp), tokens: fmtTok((t - S.enterCp) * 640) };
        }
      }
    }
    // 内容贴底，滚动量带小数，滚起来是连续的
    let over = lines.length - VIEW_ROWS;
    if (t >= S.enterLs && t < S.scroll[1]) over -= clamp(Math.ceil(listed(t)) - listed(t), 0, 1);
    const { top, bot } = claudeGrids(tx, { lines, t, input, bash, busy, idleHint: false, status: 'coda' });
    if (histEnd > 0) { // 交接开始后，上面的旧内容压暗，视线留给最后几行
      const k = mix(1, 0.35, smooth(prog(t, S.enterCp, S.enterCp + 0.8)));
      for (let r = 0; r < histEnd; r++) for (const c of top.rows[r]) if (c && !c.cont) c.a = (c.a ?? 1) * k;
    }
    if (t >= S.blink[0]) bot.cursor.on = !(prog(t, S.blink[0], S.blink[0] + 0.25) < 1 || (t >= S.blink[1] && t < S.blink[1] + 0.25));
    drawGrid(ctx, top, { alpha, shift: Math.max(0, over) * CH, clip: [0, VIEW_ROWS] });
    drawGrid(ctx, bot, { alpha });
    ctx.restore();
    if (finale && t >= S.glitch) finale.draw(ctx, t);
    if (open < 1) { ctx.fillStyle = C.line; ctx.globalAlpha = 1 - open; ctx.fillRect(0, 540 * (1 - open) - 1, 1920, 2); ctx.fillRect(0, 540 * (1 + open) - 1, 1920, 2); ctx.globalAlpha = 1; }
  }

  // 尾声开头的那片光点，单独画：坐标和终端内容是同一套，但不受窗口裁切，窄窗口时它悬在窗口上方
  function drawDots(ctx, t, flight) {
    if (t < (flight?.start ?? S.fade[0]) || t >= S.scroll[1] + 0.3 || t >= S.black) return;
    const alpha = 1, lsRow = headerLines(tx).length + transcript(1e9).length, shown = t >= S.enterLs ? Math.min(names.length, Math.ceil(listed(t))) : 0;
    let over = (t >= S.enterLs ? lsRow + 1 + shown + (t >= S.scroll[1] ? 1 : 0) : lsRow) - VIEW_ROWS;
    if (t >= S.enterLs && t < S.scroll[1]) over -= clamp(Math.ceil(listed(t)) - listed(t), 0, 1);
    ctx.save();
    // 光点落回终端：右侧排好一列光点，轮到哪一行就横着扫过去，在行首闪一格，那一行的名字随即出现
    {
      const n = names.length, span = S.scroll[1] - S.scroll[0], qa = alpha * (flight ? smooth(prog(t, flight.start, flight.start + 0.42)) : smooth(prog(t, S.fade[0] + 0.6, S.enterLs)));
      const glow = (x, y, r, color, a) => { if (a <= 0.01) return; ctx.globalAlpha = a * 0.35; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(x, y, r * 0.42, 0, 7); ctx.fill(); };
      // 呼吸：一道明暗的波从左往右慢慢扫过数字，光点随之微微胀缩，位置也轻轻漂动
      const breath = (x) => 0.5 + 0.5 * Math.sin(t * 2.2 - x * 0.012);
      if (cloud) { // 数字后面一层淡淡的云，跟着一起呼吸，随着光点落下慢慢散掉
        const left = 1 - prog(t, S.scroll[0], S.scroll[1]);
        [[0.2, C.claude], [0.55, C.line], [0.85, '#b294bb']].forEach(([fx, col], k) => {
          const cx = cloud[0] + cloud[2] * fx + 40 * Math.sin(t * 0.5 + k * 2), cy = cloud[1] + cloud[3] * (0.4 + 0.2 * Math.cos(t * 0.4 + k)), r = 250 * (0.92 + 0.12 * breath(cx));
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalAlpha = 0.13 * qa * left * (0.7 + 0.6 * breath(cx)); ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        });
        for (const c of spare) glow(c[0], c[1], 8 * (0.85 + 0.3 * breath(c[0])), C.dim, qa * left * (0.45 + 0.4 * breath(c[0])));
        ctx.globalAlpha = 1;
      }
      for (let i = 0; i < n; i++) {
        const ti = S.scroll[0] + Math.pow(i / n, 1 / POW) * span, color = flight ? (names[i].domain === 'home' ? '#ffd487' : names[i].domain === 'work' ? '#a9dfff' : '#fff3dd') : names[i].domain === 'home' ? C.claude : names[i].domain === 'work' ? C.line : C.dim;
        const qk = Q[i][2], qx = Q[i][0] + 2 * Math.sin(t * 0.9 + i * 1.3), qy = Q[i][1] + 2 * Math.cos(t * 0.7 + i * 2.1), br = breath(Q[i][0]);
        const lx = OX + 5 * CW, ly = OY + (lsRow + 1 + i - Math.max(0, over)) * CH + CH / 2;
        const radius = (4 + 4 * qk) * (0.82 + 0.36 * br) * (flight ? 1.52 : 1);
        const power = qa * qk * (flight ? 0.77 + 0.2 * br : 0.5 + 0.4 * br + 0.1 * Math.sin(t * 2.6 + i * 1.7));
        if (flight && t < flight.end && t < ti - 0.22) {
          const origin = flight.seeds[i % flight.seeds.length];
          const u = prog(t, flight.start, flight.end - hash(i * 8.1) * 0.38);
          const at = v => {
            const e = smooth(v), bend = v * (1 - v) * (1 - v), jitter = hash(i * 2.3 + 1) - 0.5;
            return [mix(origin.x, qx, e) + bend * (clamp(origin.vx, -450, 450) * 2 + jitter * 1300 * v),
              mix(origin.y, qy, e) + bend * (clamp(origin.vy, -620, 350) * 2 - 650 * v)];
          };
          const [x, y] = at(u), [x0, y0] = at(Math.max(0, u - 0.043 * (1 - smooth(prog(u, 0.68, 1)))));
          const k = smooth(prog(u, 0.42, 1)), r = mix(8, radius, k);
          const a = mix(qa, power, k);
          const trail = ctx.createLinearGradient(x0, y0, x + 0.01, y);
          trail.addColorStop(0, 'transparent'); trail.addColorStop(1, origin.color);
          ctx.globalAlpha = a; ctx.lineWidth = 3; ctx.strokeStyle = trail; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
          glow(x, y, r, origin.color, a * (1 - k)); glow(x, y, r, color, a * k);
        } else if (t < ti - 0.22) glow(qx, qy, radius, color, power);
        else if (t < ti) {
          const e = (t - ti + 0.22) / 0.22, x = mix(qx, lx, e * e), y = mix(qy, ly, e);
          ctx.globalAlpha = 0.6; ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(mix(x, qx, 0.1), mix(y, qy, 0.1)); ctx.stroke();
          glow(x, y, flight ? mix(radius, 6, e) : 6, color, flight ? mix(power, 1, e) : 1);
        } else if (t < ti + 0.14) { ctx.globalAlpha = 1 - (t - ti) / 0.14; ctx.fillStyle = color; ctx.fillRect(lx, ly - CH / 2 + 2, CW, CH - 4); }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // 键盘声的时刻表：每个字符一下，汉字按拼音多敲两下，回车单列
  const keys = [];
  const push = (times, chars) => times.forEach((t, i) => {
    const wide = isWide(chars[i].codePointAt(0));
    if (wide) keys.push({ t: t - 0.11, kind: 'key' }, { t: t - 0.055, kind: 'key' });
    keys.push({ t, kind: chars[i] === ' ' || wide ? 'space' : 'key' });
  });
  push(K.cmd, cmd); push(K.ask, ask); push(K.ls, ls); push(K.cp, cp);
  if (finale && finale.keys.length) push(finale.keys, finale.chars);
  for (const t of [S.enterCmd, S.enterAsk, S.enterLs, S.enterCp, S.enter]) if (t != null) keys.push({ t, kind: 'enter' });
  keys.sort((a, b) => a.t - b.t);

  return { drawOpening, drawCoda, drawDots, keys, S, zoomAt, glitchAt };
}
