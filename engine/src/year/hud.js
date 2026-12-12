// 文字层：左上角的日期、最近的事件、累计用量、工具；左侧的卡片；彗星旁的大数字；底部的时间标签和字幕。
// 字号分四级：日期和大数字最大，字幕其次，事件和名字再次，说明文字最小。金色只用在时间、数字和字幕的重点上。
import { clamp, mix, smooth, prog, hash } from './clock.js';
import { project } from './story.js';

const GOLD = '#F3C567', DIM = 'rgba(206,216,234,0.62)', WHITE = '#F5F7FB', RED = '#FF6B6B', CLAUDE = '#d77757';
const MONO = '"Mono Demo", "Han Demo"', HAN = '"Han Demo"';
const ls = (ctx, px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px'; };

export function makeHud({ story, text, W, H }) {
  const { T, bar } = story, s0 = story.shots[0].t0;
  // 版式。横版：日期和事件在左上，用量和技术栈在右上，字幕一行。
  // 竖版：日期和事件在左上，用量在右上，技术栈挪到右下，三块整体放大；字幕两行，底部留给手机界面。
  // A、B、C 是三块（左上、右上、技术栈）各自的平移，k 是放大倍数；块里的坐标都按横版写
  const P = H > W, KP = 1.3;
  // 竖版不给手机顶部的胶囊区和底部任务栏留空：上面三块贴近顶边，字幕靠近底边
  const LY = P ? { k: KP, A: [56 - 70 * KP, 98 - 80 * KP], B: [W - 56 - (W - 70) * KP, 70 - 62 * KP], C: [W - 56 - (W - 70) * KP, 1408 - 262 * KP], top: 0, lx: 0, listY: 192, stackY: 262,
      cap: 1766, capFont: 56, gap: 84, whenUp: 72, whenFont: 30, rw: [56 + 310 * KP, 98], heroK: 0.45 }
    : { k: 1, A: [0, 0], B: [0, 0], C: [0, 0], top: 0, lx: 0, listY: 172, stackY: 262, cap: 958, capFont: 45, gap: 0, whenUp: 58, whenFont: 25, rw: [380, 80], heroK: 0.95 };
  // 倒回时按日期排序逐条退去；累计用量的数字和标题之间多留一点行距
  const byDay = P || story.layout.rewind_fleet, airy = P || story.layout.compact_labels;
  const cards = story.nodes.filter((n) => n.card);
  const cardEnd = cards.length ? Math.max(...cards.map((c) => c.until)) : 0;
  const toolXY = {};
  // 每天的消耗：由累计曲线相邻两天相减得到
  const E = story.energy, daily = E.map((v, i) => Math.max(0, (Math.min(1, v) - (i ? Math.min(1, E[i - 1]) : 0)) * story.tokensTotal)), dailyMax = Math.max(1, ...daily);
  const fmtTok = (n) => (n >= 1e8 ? [(n / 1e8).toFixed(1), '亿'] : n >= 1e4 ? [Math.round(n / 1e4).toLocaleString('en-US'), '万'] : [String(Math.round(n)), '']);
  const shadow = (ctx, blur = 8) => { ctx.shadowColor = 'rgba(0,0,0,0.88)'; ctx.shadowBlur = blur; ctx.shadowOffsetY = 1; };
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };


  // 日期：数字变动时上下滚
  function rollDate(ctx, t, x, y, color) {
    const d = story.dayAt(t), d0 = Math.floor(d + 1e-6), fr = d - d0, iso = story.dayIso;
    const a = iso(d0), b = iso(Math.min(d0 + 1, story.DAYS));
    ctx.font = `700 46px ${MONO}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ls(ctx, 0);
    const cw = ctx.measureText('0').width + 1.5, hh = 50;
    ctx.save(); ctx.beginPath(); ctx.rect(x - 4, y - hh / 2 - 2, cw * 10 + 8, hh + 4); ctx.clip();
    ctx.fillStyle = color;
    const ga = ctx.globalAlpha;
    for (let i = 0; i < 10; i++) {
      if (a[i] === b[i] || fr < 0.002) { ctx.globalAlpha = ga; ctx.fillText(a[i], x + i * cw, y); continue; }
      ctx.globalAlpha = ga * (1 - fr); ctx.fillText(a[i], x + i * cw, y - fr * hh * 0.8);
      ctx.globalAlpha = ga * fr; ctx.fillText(b[i], x + i * cw, y + (1 - fr) * hh * 0.8);
    }
    ctx.restore(); ctx.globalAlpha = ga;
  }

  // 点题的那一句（镜上写了 hero）：画面正中的两行大字。字幕里用换行分开，第一行（比如年份）更大，第二行约是它的四分之三；
  // 由小到大慢慢铺开，金色的字上每隔几秒扫过一道光，背后压一层暗底
  function heroTitle(ctx, t, c, on) {
    const [l1, l2 = ''] = c.text.includes('\n') ? c.text.split('\n') : ['', c.text];
    const out = 1 - smooth(prog(t, c.t1 - 1.2, c.t1)), a = on * out * smooth(prog(t, c.t0, c.t0 + 0.9)), g = smooth(prog(t, c.t0, c.t0 + Math.min(3, (c.t1 - c.t0) * 0.5)));
    const cx = W / 2, cy = H * (P ? 0.47 : 0.5);
    let f1 = P ? 136 : 168, f2 = f1 * 0.75;
    ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const segs = parse(l2), meas = (f) => { ctx.font = `700 ${f}px ${HAN}`; ls(ctx, f * 0.05); return segs.reduce((v, sg) => v + ctx.measureText(sg.text).width, 0); };
    const fit = Math.min(1, (W - 90) / meas(f2)); f1 *= fit; f2 *= fit;
    const w2 = meas(f2);
    const sd = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w2 * 0.75, 520)); sd.addColorStop(0, 'rgba(2,4,10,0.62)'); sd.addColorStop(0.6, 'rgba(2,4,10,0.34)'); sd.addColorStop(1, 'rgba(2,4,10,0)');
    ctx.globalAlpha = a; ctx.fillStyle = sd; ctx.fillRect(0, cy - 900, W, 1800);
    ctx.translate(cx, cy); const sc = mix(0.86, 1, g); ctx.scale(sc, sc);
    ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 3;
    const sweep = (w, base) => { const p = ((t - c.t0) / 3.4) % 1, gr = ctx.createLinearGradient(-w / 2 - 240, 0, w / 2 + 240, 0), k = 0.08; gr.addColorStop(0, base); gr.addColorStop(clamp(p - k), base); gr.addColorStop(clamp(p), '#FFF1CC'); gr.addColorStop(clamp(p + k), base); gr.addColorStop(1, base); return gr; };
    const y1 = -f2 * 0.62, y2 = f1 * 0.44;
    if (l1) {
      ctx.font = `700 ${f1}px ${MONO}`; ls(ctx, f1 * 0.06); const w1 = ctx.measureText(l1).width - f1 * 0.06;
      ctx.globalAlpha = a; ctx.fillStyle = sweep(w1, '#FFE9A8'); ctx.fillText(l1, -w1 / 2, y1);
      ctx.shadowBlur = 0; // 两边各一道渐隐的线
      for (const sgn of [-1, 1]) { const xa = sgn * (w1 / 2 + f1 * 0.2), xb = xa + sgn * f1 * 0.7 * g, gr = ctx.createLinearGradient(xa, 0, xb, 0); gr.addColorStop(0, 'rgba(243,197,103,0.9)'); gr.addColorStop(1, 'rgba(243,197,103,0)'); ctx.strokeStyle = gr; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(xa, y1); ctx.lineTo(xb, y1); ctx.stroke(); }
      ctx.shadowBlur = 26;
    }
    ctx.font = `700 ${f2}px ${HAN}`; ls(ctx, f2 * 0.05);
    let x = -w2 / 2; const gold = sweep(w2, '#F5C04E');
    for (const sg of segs) { ctx.globalAlpha = a; ctx.fillStyle = sg.hi ? gold : WHITE; ctx.fillText(sg.text, x, l1 ? y2 : 0); x += ctx.measureText(sg.text).width; }
    ls(ctx, 0); ctx.shadowBlur = 0;
    const lw = (w2 / 2 + 20) * g, ly = (l1 ? y2 : 0) + f2 * 0.72, g3 = ctx.createLinearGradient(-lw, 0, lw, 0);
    g3.addColorStop(0, 'rgba(243,197,103,0)'); g3.addColorStop(0.5, 'rgba(255,226,150,0.95)'); g3.addColorStop(1, 'rgba(243,197,103,0)');
    ctx.globalAlpha = a * g; ctx.fillStyle = g3; ctx.fillRect(-lw, ly, lw * 2, 3);
    if (c.when) { // 金线下面一行小字（时间标签那一栏的内容），金线铺开以后再出现
      ctx.textAlign = 'center'; ctx.font = `700 ${LY.whenFont * (P ? 1 : 1.2)}px ${MONO}`; ls(ctx, 4);
      ctx.globalAlpha = a * smooth(prog(t, c.t0 + 1.2, c.t0 + 2.2)); ctx.fillStyle = GOLD; shadow(ctx, 10);
      ctx.fillText(c.when, 0, ly + f2 * 0.42 + 4); ls(ctx, 0);
    }
    ctx.restore();
  }

  // 带 ** 的字幕拆成段
  const parse = (s) => s.split('**').map((seg, i) => ({ text: seg, hi: i % 2 === 1 })).filter((x) => x.text);

  function draw(ctx, t, info, focus) {
    const captionOn = info.depart * smooth(prog(t, T.in + 0.25, T.in + 0.9)) * (1 - smooth(prog(t, T.out - 0.15, T.out + 0.2)));
    if (captionOn <= 0) return;
    const on = captionOn * (info.overlay ?? 1);
    ctx.save();
    const k = story.shotAt(t), shot = k >= 0 ? story.shots[k] : null;
    const halt = shot && shot.halt ? smooth(prog(t, shot.t0, shot.t0 + 0.2)) * (1 - smooth(prog(t, shot.t1 - 0.3, shot.t1))) : 0;

    // ── 左上角
    ctx.save(); ctx.translate(LY.A[0], LY.A[1]); ctx.scale(LY.k, LY.k);
    shadow(ctx, 10); ctx.globalAlpha = on;
    rollDate(ctx, t, 70 + LY.lx, 80 + LY.top, halt > 0.5 ? RED : WHITE);
    ctx.font = `500 19px ${HAN}`; ls(ctx, 4); ctx.fillStyle = DIM; ctx.textBaseline = 'middle';
    ctx.fillText(text.hud.day.replace('{n}', Math.min(story.DAYS, Math.round(story.dayAt(t))) + 1), 72 + LY.lx, 124 + LY.top);
    ls(ctx, 0);
    const rev = t < T.rw1, dRev = story.dayAt(t), inStory = rev ? 1 : smooth(prog(t, s0, s0 + 0.5)); // 开头的预览和倒回：事件和技术栈按日期显示
    // 最近的几件事（行数是 script.json 的 space.hud_rows，默认三行）：新的从上面滚进来，旧的往下让，越往下越淡
    const items = byDay && rev ? story.hud.filter(h => h.day <= dRev).sort((a,b) => a.day - b.day) : story.hud;
    const idx = rev ? items.filter((h) => h.day <= dRev).length : items.filter((h) => t >= h.t).length, Y0 = LY.listY, NR = story.hudRows, RH = NR > 3 ? 37 : 40;
    let rows = 0;
    ctx.translate(LY.lx, 0);
    if (idx > 0 && inStory > 0) {
      const u = rev ? 1 : smooth(prog(t, items[idx - 1].t, items[idx - 1].t + 0.36));
      ctx.save(); ctx.beginPath(); ctx.rect(40, Y0 - RH * 0.62, 600, RH * NR + 6); ctx.clip();
      for (let j = 0; j < NR + 1 && idx - 1 - j >= 0; j++) {
        const it = items[idx - 1 - j], y = Y0 + (j - 1 + u) * RH, w = j === 0 ? u : j === 1 ? 1 - u : 0, fs = mix(21, 28, w);
        const a = on * inStory * (j === 0 ? u : j === NR ? 1 - u : 1) * mix(0.62, 1, w) * (1 - Math.max(0, j - 3 + u) * 0.2);
        if (a < 0.02) continue;
        ctx.globalAlpha = a * 0.75; ctx.font = `500 15px ${MONO}`; ctx.fillStyle = DIM; ctx.fillText(it.date, 74, y + 1);
        ctx.globalAlpha = a; ctx.fillStyle = it.color; ctx.fillRect(134, y - fs * 0.45, 4, fs * 0.9);
        ctx.font = `500 14px ${HAN}`;
        const reserve = ctx.measureText(it.tag || '').width + (it.proj ? ctx.measureText(it.proj).width + 26 : 0) + 12;
        ctx.font = `${w > 0.5 ? 700 : 500} ${fs.toFixed(1)}px ${HAN}`; ctx.fillStyle = w > 0.5 ? it.color : '#dfe5f0';
        const maxWidth = P ? Math.max(80, 467 - 148 - reserve) : 2000;
        ctx.fillText(it.text, 148, y + 1, maxWidth);
        let tx = 148 + Math.min(maxWidth,ctx.measureText(it.text).width) + 12;
        if (it.proj) { // 这件事属于哪个项目
          ctx.font = `600 14px ${HAN}`; const pw = ctx.measureText(it.proj).width + 16;
          ctx.globalAlpha = a * 0.16; ctx.fillStyle = it.color; ctx.shadowBlur = 0; rr(ctx, tx, y - 11, pw, 22, 5); ctx.fill();
          ctx.globalAlpha = a * 0.7; ctx.strokeStyle = it.color; ctx.lineWidth = 1; ctx.stroke();
          ctx.globalAlpha = a * 0.95; ctx.fillStyle = it.color; ctx.fillText(it.proj, tx + 8, y + 1); shadow(ctx, 10);
          tx += pw + 10;
        }
        ctx.globalAlpha = a * 0.6; ctx.font = `500 14px ${HAN}`; ctx.fillStyle = DIM; ctx.fillText(it.tag, tx, y + 2);
      }
      ctx.restore();
      rows = Math.min(NR, idx);
      ctx.globalAlpha = on * inStory * 0.3; ctx.fillStyle = '#9fb0d0'; ctx.shadowBlur = 0; ctx.fillRect(60, Y0 - 22, 1.2, RH * NR - 4); shadow(ctx, 10);
    }
    ctx.translate(-LY.lx, 0);
    ctx.restore();
    ctx.save(); ctx.translate(LY.B[0], LY.B[1]); ctx.scale(LY.k, LY.k);
    // ── 右上角：累计用量实时跳动，下面是最近两个月每天的消耗，再下面是技术栈（用过的工具和专业组件，新的从上面滚进来）
    const RX = W - 70, tok = story.tokensAt(t), [num, unit] = fmtTok(tok);
    ctx.textAlign = 'right'; ctx.globalAlpha = on; shadow(ctx, 10);
    // 回顾开头只保留每日变化。开始倒带后再显示累计值，点题句给出全年值时不重复。
    if (story.layout.compact_labels) {
      const hero = story.captions.find(c => c.hero && t >= c.t0 && t < c.t1);
      const title = hero ? smooth(prog(t, hero.t0, hero.t0+1)) * (1-smooth(prog(t, hero.t1-1.2, hero.t1))) : 0;
      ctx.globalAlpha = on * smooth(prog(t, T.rw0+0.5, T.rw0+1.1)) * (1-title);
    }
    ctx.font = `500 18px ${HAN}`; ls(ctx, 3); ctx.fillStyle = DIM; ctx.fillText(text.hud.counter, RX, 62 + LY.top); ls(ctx, 0);
    ctx.font = `500 24px ${HAN}`; ctx.fillStyle = '#e9d9a8'; ctx.fillText(unit, RX, (airy ? 124 : 112) + LY.top); const uw = ctx.measureText(unit).width + 10;
    ctx.font = `700 56px ${MONO}`; ctx.fillStyle = GOLD; ctx.fillText(num, RX - uw, (airy ? 119 : 106) + LY.top);
    const dNow = clamp(story.dayAt(t), 0, story.DAYS), di = Math.floor(dNow), today = daily[Math.min(di, daily.length - 1)] || 0, [tn, tu] = fmtTok(today);
    ctx.font = `500 16px ${HAN}`; ls(ctx, 1); ctx.fillStyle = 'rgba(160,232,200,0.9)'; ctx.fillText(text.hud.today.replace('{n}', tn + ' ' + tu), RX, (airy ? 152 : 148) + LY.top); ls(ctx, 0);
    // 每日消耗的小柱子：最右一根是今天
    const BN = 56, BW = 4, BG = 2, BH = 46, BY = 214 + LY.top;
    ctx.shadowBlur = 0;
    for (let i = 0; i < BN; i++) {
      const d = di - i; if (d < 0) break;
      const hgt = Math.max(1.5, Math.sqrt((daily[d] || 0) / dailyMax) * BH), x = RX - i * (BW + BG) - BW;
      ctx.globalAlpha = on * (i === 0 ? 1 : 0.2 + 0.5 * (1 - i / BN)); ctx.fillStyle = i === 0 ? GOLD : '#9fb6e6'; ctx.fillRect(x, BY - hgt, BW, hgt);
    }
    ctx.globalAlpha = on * 0.25; ctx.fillStyle = '#9fb0d0'; ctx.fillRect(RX - BN * (BW + BG), BY + 2, BN * (BW + BG), 1);
    ctx.restore();
    ctx.save(); ctx.translate(LY.C[0], LY.C[1]); ctx.scale(LY.k, LY.k); ctx.textAlign = 'right';
    // 技术栈
    const st = byDay && rev ? story.stack.filter(e => e.day <= dRev).sort((a,b) => a.day - b.day) : story.stack;
    const sn = rev ? st.filter((e) => e.day <= dRev).length : st.filter((e) => t >= e.t).length, SY = LY.stackY, SH = 31;
    for (const e of st) if (e.kind === 'tool') toolXY[e.key] = [RX - 60, SY];
    if (sn > 0 && inStory > 0) {
      shadow(ctx, 8);
      ctx.globalAlpha = on * inStory; ctx.font = `500 15px ${HAN}`; ls(ctx, 3); ctx.fillStyle = DIM; ctx.fillText(text.hud.stack.replace('{n}', sn), RX, SY - 22); ls(ctx, 0);
      const u = rev ? 1 : smooth(prog(t, st[sn - 1].t, st[sn - 1].t + 0.36));
      ctx.save(); ctx.beginPath(); ctx.rect(RX - 420, SY - SH * 0.6, 440, SH * 5 + 4); ctx.clip();
      for (let j = 0; j < 6 && sn - 1 - j >= 0; j++) {
        const e = st[sn - 1 - j], y = SY + (j - 1 + u) * SH, w = j === 0 ? u : j === 1 ? 1 - u : 0;
        const al = on * inStory * (j === 0 ? u : j === 5 ? 1 - u : 1) * mix(0.5, 1, w) * (1 - Math.max(0, j - 2 + u) * 0.16);
        if (al < 0.02) continue;
        const col = e.kind === 'tool' ? CLAUDE : '#9fe8ff';
        ctx.globalAlpha = al; ctx.font = `${w > 0.5 ? 700 : 500} ${mix(17, 21, w).toFixed(1)}px ${MONO}`; ctx.fillStyle = w > 0.5 ? '#ffffff' : '#d5deec'; ctx.fillText(e.text, RX - 16, y + 1);
        const tw = ctx.measureText(e.text).width;
        ctx.fillStyle = col; ctx.shadowBlur = 0; ctx.beginPath(); if (e.kind === 'tool') ctx.arc(RX - 5, y, 4, 0, 6.3); else { ctx.moveTo(RX - 5, y - 5); ctx.lineTo(RX, y); ctx.lineTo(RX - 5, y + 5); ctx.lineTo(RX - 10, y); } ctx.fill(); shadow(ctx, 8);
        ctx.globalAlpha = al * 0.6; ctx.font = `500 13px ${MONO}`; ctx.fillStyle = DIM; ctx.fillText(e.date, RX - 30 - tw, y + 1);
      }
      ctx.restore();
    }
    ctx.restore();
    ctx.textAlign = 'left';

    // ── 左侧卡片（整改技能）：最多同时四张，新的从下面进来，旧的往上滚走
    if (cards.length && t >= cards[0].t - 0.2 && t < cardEnd + 0.5) {
      const ca = on * (1 - smooth(prog(t, cardEnd, cardEnd + 0.45)));
      const n = cards.filter((c) => t >= c.t).length, CW = 410, CHh = 60, GAP = 8, CX = 70, CY = 448;
      ctx.globalAlpha = ca * smooth(prog(t, cards[0].t - 0.2, cards[0].t + 0.2)); ctx.font = `500 15px ${HAN}`; ls(ctx, 3); ctx.fillStyle = DIM; ctx.fillText(text.hud.cards_title, CX + 2, CY - 22); ls(ctx, 0);
      if (n > 0) {
        const u = smooth(prog(t, cards[n - 1].t, cards[n - 1].t + 0.36)), off = Math.max(0, n - 4);
        for (let i = Math.max(0, off - 1); i < n; i++) {
          const c = cards[i], slot = i - off + (n > 4 ? 1 - u : 0), isNew = i === n - 1;
          const a = ca * (isNew ? u : slot < 0 ? clamp(1 + slot) : 1);
          if (a < 0.02) continue;
          const cx = CX - (isNew && n <= 4 ? 26 * (1 - u) : 0), y = CY + slot * (CHh + GAP), col = story.byId[c.id].color;
          ctx.globalAlpha = a; ctx.shadowBlur = 0;
          rr(ctx, cx, y, CW, CHh, 6); ctx.fillStyle = 'rgba(13,17,29,0.8)'; ctx.fill(); ctx.strokeStyle = 'rgba(140,160,210,0.16)'; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = col; rr(ctx, cx, y, 4, CHh, 2); ctx.fill();
          if (isNew) { ctx.globalAlpha = a * (1 - u) * 0.5; ctx.fillStyle = col; rr(ctx, cx, y, CW, CHh, 6); ctx.fill(); ctx.globalAlpha = a; }
          ctx.font = `600 20px ${MONO}`; ctx.fillStyle = WHITE; ctx.fillText(c.text, cx + 20, y + 22);
          ctx.font = `500 14px ${HAN}`; ls(ctx, 1); ctx.fillStyle = DIM; ctx.fillText(c.sub || '', cx + 20, y + 44); ls(ctx, 0);
          ctx.textAlign = 'right'; ctx.font = `700 12px ${MONO}`; ctx.fillStyle = col; ctx.fillText('SKILL', cx + CW - 16, y + 22); ctx.textAlign = 'left';
        }
      }
    }

    // ── 倒回：日期旁边亮出标记，画面上有几道横向的拉丝往回扫
    if (t >= T.rw0 - 0.2 && t < T.rw1 + 0.3) {
      const ra = smooth(prog(t, T.rw0 - 0.2, T.rw0 + 0.15)) * (1 - smooth(prog(t, T.rw1 - 0.1, T.rw1 + 0.3))), f = Math.floor(t * 30 + 0.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; shadow(ctx, 10);
      ctx.globalAlpha = on * ra * (byDay ? 0.88 + 0.12 * Math.cos(t * 5) : 0.55 + 0.45 * (Math.floor(t * 5) % 2)); ctx.font = `700 ${26 * LY.k}px ${MONO}`; ctx.fillStyle = GOLD; ctx.fillText(text.hud.rewind || '', LY.rw[0], LY.rw[1]);
      ctx.shadowBlur = 0; ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < (byDay ? 0 : 9); i++) {
        const y = hash(i * 3.7 + f * 0.61) * H, hgt = 1 + hash(i * 5.1 + f * 1.3) * 3, x = hash(i * 2.3 + f * 0.47) * W * 0.6, w = W * (0.3 + 0.7 * hash(i * 7.9 + f * 0.83));
        const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, 'rgba(200,220,255,0)'); g.addColorStop(0.2, 'rgba(200,220,255,0.9)'); g.addColorStop(1, 'rgba(200,220,255,0)');
        ctx.globalAlpha = ra * (0.06 + 0.16 * hash(i * 9.3 + f * 1.7)); ctx.fillStyle = g; ctx.fillRect(x, y, w, hgt);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // ── 底部：时间标签加字幕。字一个一个升上来，重点是金色
    for (const c of story.captions) {
      if (t < c.t0 || t > c.t1) continue;
      if (c.hero) { heroTitle(ctx, t, c, captionOn); continue; }
      // 淡出用 0.45 秒，下一条在淡出结束时接着升起，亮度连续变化，不闪
      const out = 1 - smooth(prog(t, c.t1 - 0.45, c.t1)), base = captionOn * out, yo = -6 * (1 - out);
      const hu = smooth(prog(t, c.t0, c.t0 + 0.5));
      const grow = c.hero ? smooth(prog(t, c.t0 + 0.5, c.t0 + (c.t1 - c.t0) * 0.72)) : 0;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; shadow(ctx, 12);
      ctx.font = `700 ${LY.capFont}px ${HAN}`; ls(ctx, 3 + 5 * grow);
      // 拆成一个个字，量好宽度；一行放不下（竖版）就在最靠中间的逗号后面折成两行
      const chars = parse(c.text).flatMap((sg) => [...sg.text].map((ch) => ({ ch, hi: sg.hi }))).map((o) => ({ ...o, w: ctx.measureText(o.ch).width }));
      const width = (arr) => arr.reduce((v, o) => v + o.w, 0);
      let lines = [chars];
      const explicit = P ? chars.findIndex(o => o.ch === '\n') : -1;
      if (explicit >= 0) lines = [chars.slice(0,explicit), chars.slice(explicit+1)];
      else if (width(chars) > W - 110) {
        const n = chars.length, cuts = []; for (let i = 2; i < n - 2; i++) if ('，、：；'.includes(chars[i - 1].ch)) cuts.push(i);
        const hi0 = chars.findIndex((o) => o.hi), cut = cuts.length ? cuts.reduce((a2, b2) => (Math.abs(b2 - n / 2) < Math.abs(a2 - n / 2) ? b2 : a2)) : hi0 > 1 ? hi0 : Math.ceil(n / 2);
        lines = [chars.slice(0, cut), chars.slice(cut)];
      }
      const maxw = Math.max(...lines.map(width)), fit = Math.min(1, (W - 70) / maxw), sc = Math.min(1 + LY.heroK * grow, (W - 70) / maxw) * (grow > 0 ? 1 : fit);
      const cy = LY.cap + yo - 22 * grow, top = cy - ((lines.length - 1) * LY.gap) / 2;
      if (c.when) { // 时间标签在字幕上方，两边各一道渐隐的线。竖版按两行字幕的位置放，字幕一行两行时标签不跳
        const wy = (P ? LY.cap - LY.gap / 2 : LY.cap) - LY.whenUp;
        const wIn = c.whenKeepIn ? 1 : hu, wOut = c.whenKeepOut ? 1 : out, wa = captionOn * wIn * wOut;
        ctx.save(); ctx.textAlign = 'center'; ctx.font = `700 ${LY.whenFont}px ${MONO}`; ls(ctx, 5); const ww = ctx.measureText(c.when).width;
        ctx.globalAlpha = wa; ctx.fillStyle = GOLD; ctx.fillText(c.when, W / 2 + 2, wy);
        ctx.shadowBlur = 0;
        for (const sg of [-1, 1]) { const xa = W / 2 + sg * (ww / 2 + 20), xb = xa + sg * 62 * wIn, g = ctx.createLinearGradient(xa, 0, xb, 0); g.addColorStop(0, 'rgba(243,197,103,0.9)'); g.addColorStop(1, 'rgba(243,197,103,0)'); ctx.globalAlpha = wa; ctx.strokeStyle = g; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(xa, wy); ctx.lineTo(xb, wy); ctx.stroke(); }
        ctx.restore(); shadow(ctx, 12);
      }
      ctx.font = `700 ${LY.capFont}px ${HAN}`; ls(ctx, 3 + 5 * grow);
      let i = 0;
      lines.forEach((line, li) => {
        const lw = width(line);
        ctx.save(); ctx.translate(W / 2, top + li * LY.gap * sc); ctx.scale(sc, sc);
        let gold = ctx.createLinearGradient(0, -22, 0, 24); gold.addColorStop(0, '#FFEDB5'); gold.addColorStop(1, '#F2B63C');
        if (c.hero) { // 一道光从左到右扫过金色的字
          const p = ((t - c.t0) / 2.6) % 1, g2 = ctx.createLinearGradient(-lw / 2 - 200, 0, lw / 2 + 200, 0), w = 0.07;
          g2.addColorStop(0, '#F5C04E'); g2.addColorStop(clamp(p - w), '#F5C04E'); g2.addColorStop(clamp(p), '#FFFDF2'); g2.addColorStop(clamp(p + w), '#F5C04E'); g2.addColorStop(1, '#F5C04E');
          gold = g2;
        }
        let x = -lw / 2;
        for (const o of line) {
          const cu = smooth(prog(t, c.t0 + 0.04 + i * 0.016, c.t0 + 0.5 + i * 0.016));
          ctx.globalAlpha = base * cu; ctx.fillStyle = o.hi ? gold : WHITE; ctx.fillText(o.ch, x, 14 * (1 - cu));
          x += o.w; i++;
        }
        ctx.restore();
      });
      ls(ctx, 0);
      if (grow > 0.02) { // 字幕下面一道向两边展开的金线
        const lw = ((maxw * sc) / 2 + 30) * grow, ly = top + (lines.length - 1) * LY.gap * sc + 40 * sc, g3 = ctx.createLinearGradient(W / 2 - lw, 0, W / 2 + lw, 0);
        g3.addColorStop(0, 'rgba(243,197,103,0)'); g3.addColorStop(0.5, 'rgba(255,226,150,0.95)'); g3.addColorStop(1, 'rgba(243,197,103,0)');
        ctx.globalAlpha = base * grow; ctx.shadowBlur = 0; ctx.fillStyle = g3; ctx.fillRect(W / 2 - lw, ly, lw * 2, 2);
      }
    }
    ctx.restore();
  }
  return { draw, toolPos: (key) => toolXY[key] || null };
}
