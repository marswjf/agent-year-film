// 彗星：有名字的几颗（拖尾光粒、亮芯、十字星芒、名字和事件标签）、没有名字的小彗星，以及各种动效。
// 拖尾里的每粒光是彗星若干秒前留在原地的：彗星变道、加速，尾巴跟着弯、跟着拉长。
import { hash, clamp, mix, smooth, prog } from './clock.js';
import { project } from './story.js';
import { makeCompactLabels } from './compact_labels.js';

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const easeOut = (u) => 1 - Math.pow(1 - clamp(u), 3);
const back = (u) => { u = clamp(u); const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }; // 冲过头再回来一点
const TAIL = 1.7; // 光粒存活的秒数
const MINI = { home: '#FFC857', work: '#7FB0FF', other: '#BCC6DA' };
const CHIP = [['#F6C955', '#2a1c00'], ['#CDD6E4', '#141a24'], ['#E2A574', '#2a1400']];
const TECH = '#9fe8ff';
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];

export function makeComets({ story, text, W, H }) {
  const { tracks, byId, T, minis } = story;
  const compact = story.layout.compact_labels ? makeCompactLabels(story, text, W, H) : null;
  const reverse = story.layout.rewind_fleet;
  // 光晕和星芒的贴图
  const glows = new Map();
  const glow = (hex) => {
    if (!glows.has(hex)) {
      const c = mk(128, 128), g = c.getContext('2d'), col = rgb(hex), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.07, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.18, rgba(col, 0.6)); gr.addColorStop(0.45, rgba(col, 0.14)); gr.addColorStop(1, rgba(col, 0));
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128); glows.set(hex, c);
    }
    return glows.get(hex);
  };
  const spike = (() => { const c = mk(256, 9), g = c.getContext('2d'), im = g.createImageData(256, 9);
    for (let y = 0; y < 9; y++) for (let x = 0; x < 256; x++) { const u = Math.abs(x - 127.5) / 127.5, v = Math.abs(y - 4) / 4.5, a = Math.pow(1 - u, 2.6) * Math.exp(-v * v * 5); const o = (y * 256 + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = a * 255; }
    g.putImageData(im, 0, 0); return c; })();
  // 柔边的光环：中间一圈亮，两侧渐隐
  const softRing = (ctx, x, y, r, w, col, a) => {
    if (r < 2 || a < 0.01) return;
    const r0 = Math.max(0, r - w), g = ctx.createRadialGradient(x, y, r0, x, y, r + w);
    g.addColorStop(0, rgba(col, 0)); g.addColorStop(0.42, rgba(col, 0.5 * a)); g.addColorStop(0.5, `rgba(255,255,255,${0.95 * a})`); g.addColorStop(0.58, rgba(col, 0.5 * a)); g.addColorStop(1, rgba(col, 0));
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r + w, 0, 6.3); ctx.arc(x, y, r0, 0, 6.3, true); ctx.fill('evenodd');
  };

  // ── 汇入：来源彗星身上挂过的功能，一个个脱落成带名字的光点，绕着弯飞进目标；每到一个，目标亮一级
  for (const fx of story.fx) {
    if (fx.type !== 'gather') continue;
    const sparks = [];
    fx.from.forEach((src, si) => {
      const names = story.nodes.filter((n) => n.type === 'feature' && n.id === src && n.t < fx.t).slice(-6);
      names.forEach((n, i) => sparks.push({ src, name: n.text, slot: i, si }));
    });
    for (let j = 0; j < 10; j++) sparks.push({ src: null, name: '', slot: j, si: 9 }); // 四周没有名字的小光
    const span = fx.t1 - fx.t;
    sparks.sort((a, b) => hash(a.slot * 3.7 + a.si * 9.1) - hash(b.slot * 3.7 + b.si * 9.1));
    sparks.forEach((s, j) => { s.ts = fx.t + (j / sparks.length) * 0.6 * span; s.dur = 0.38 * span + 0.2; s.ta = s.ts + s.dur; s.ph = hash(j * 5.3 + fx.t) * 6.283; });
    fx.sparks = sparks;
  }
  for (const tr of tracks) {
    tr.flares = story.fx.filter((f) => (f.type === 'flare' || f.type === 'merge') && f.id === tr.id);
    tr.gathers = story.fx.filter((f) => f.type === 'gather' && f.id === tr.id);
  }
  const flareOf = (tr, t) => {
    let v = 0;
    for (const f of tr.flares) {
      const dt = t - f.t, k = f.type === 'merge' ? (f.small ? 0.6 : 1.15) : f.k, tau = f.type === 'merge' ? 0.32 : 0.55;
      if (dt < -0.08) continue;
      v += dt < 0 ? k * (1 + dt / 0.08) : k * Math.exp(-dt / tau) * (f.flicker && dt < story.bar * 2 ? 0.55 + 0.75 * (Math.sin(t * 41) > 0.1 ? 1 : 0.2) : 1);
    }
    for (const g of tr.gathers) { // 汇入的光点每到一个：闪一下，并且一直亮上去，直到爆开
      if (t < g.t || t > g.t1 + 0.2) continue;
      for (const s of g.sparks) if (t >= s.ta) v += 0.16 + 0.7 * Math.exp(-(t - s.ta) / 0.22);
    }
    return v;
  };

  // ── 舰队：只在开场（全年走完时的样子）和片尾出现的中小彗星，带光粒拖尾，分布在远、中、近三层。
  //    每颗有一个「出现的日子」：倒回时随日期一颗颗退场
  const FLEET = Array.from({ length: story.fleet ?? 88 }, (_, j) => {
    let y = (hash(j * 3.3 + 1) - 0.5) * 24; const z = -36 + hash(j * 5.9 + 2) * 47;
    if (Math.abs(y) < 3.2 && Math.abs(z) < 4) y += y < 0 ? -3.4 : 3.4; // 中间留给有名字的几颗
    const tr = tracks[j % tracks.length];
    return { y, z, x0: hash(j * 7.1 + 3) * 100, dv: (hash(j * 9.7 + 4) - 0.3) * 3.4, day: hash(j * 2.3 + 5) * story.DAYS * 0.96, hex: tr.color, col: tr.rgb, size: 0.7 + hash(j * 4.1) * 1.0, seed: j * 17.3 };
  });
  function medium(ctx, cam, x, y, z, len, m, a, tau) {
    if (a < 0.02 || !project(cam, x, y, z, p)) return;
    if (p[0] < -200 || p[0] > W + 200 || p[1] < -80 || p[1] > H + 80) return;
    const hx = p[0], hy = p[1], sc = scaleAt(cam, p[2]) * m.size, f = fog(p[2]) * a;
    for (let k = 0; k < 26; k++) {
      const u = (hash(m.seed + k * 1.7) + tau * 0.8) % 1, r = 0.16 * u;
      if (!project(cam, x - len * u, y + (hash(m.seed + k * 3.1) - 0.5) * r * 2, z + (hash(m.seed + k * 4.7) - 0.5) * r, q)) continue;
      const s = clamp(sc * (1.7 - u) * 1.1, 0.8, 2.4);
      ctx.globalAlpha = Math.min(1, f * Math.pow(1 - u, 1.3) * (0.3 + 0.7 * hash(m.seed + k + Math.floor(tau * 11)))); ctx.fillStyle = u < 0.15 ? '#ffffff' : m.hex; ctx.fillRect(q[0] - s / 2, q[1] - s / 2, s, s);
    }
    if (project(cam, x - len * 0.55, y, z, q)) {
      const g = ctx.createLinearGradient(hx, hy, q[0], q[1]); g.addColorStop(0, `rgba(255,255,255,${0.9 * f})`); g.addColorStop(0.3, rgba(m.col, 0.6 * f)); g.addColorStop(1, rgba(m.col, 0));
      ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = clamp(2.6 * sc, 0.8, 4); ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(q[0], q[1]); ctx.stroke();
    }
    const gs = 38 * sc + 8; ctx.globalAlpha = Math.min(1, f * 1.15); ctx.drawImage(glow(m.hex), hx - gs / 2, hy - gs / 2, gs, gs);
    const sh = 22 * sc + 4; ctx.globalAlpha = f * 0.7; ctx.drawImage(spike, hx - sh, hy - 1, sh * 2, 2);
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(Math.PI / 2); ctx.drawImage(spike, -sh * 1.3, -1, sh * 2.6, 2); ctx.restore();
  }

  const p = [0, 0, 0], q = [0, 0, 0], a5 = new Float32Array(5), b5 = new Float32Array(5), c5 = new Float32Array(5);
  const scaleAt = (cam, depth) => clamp(cam.f / depth / 57, 0.12, 3.4);
  const fog = (depth) => clamp(1.4 - depth / 62, 0.28, 1);

  // 一颗小彗星：亮点加一小段尾巴
  function small(ctx, cam, x, y, z, len, col, a, size = 1) {
    if (a < 0.01 || !project(cam, x, y, z, p)) return false;
    if (p[0] < -60 || p[0] > W + 60 || p[1] < -40 || p[1] > H + 40) return false;
    const sc = scaleAt(cam, p[2]) * size, f = fog(p[2]) * a;
    if (len !== 0 && project(cam, x - len, y, z, q)) {
      const g = ctx.createLinearGradient(p[0], p[1], q[0], q[1]); g.addColorStop(0, rgba(col, 0.8 * f)); g.addColorStop(1, rgba(col, 0));
      ctx.strokeStyle = g; ctx.globalAlpha = 1; ctx.lineWidth = clamp(2.2 * sc, 0.7, 2.6); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    }
    ctx.globalAlpha = f; ctx.fillStyle = '#fff'; const r = clamp(2.4 * sc, 1, 3); ctx.fillRect(p[0] - r / 2, p[1] - r / 2, r, r);
    ctx.globalAlpha = f * 0.5; ctx.fillStyle = rgba(col, 1); ctx.beginPath(); ctx.arc(p[0], p[1], r * 2.2, 0, 6.3); ctx.fill();
    return true;
  }
  // 汇入的一粒光在某一刻的位置（世界坐标）。e 是沿途进度
  function sparkAt(fx, s, t, e, out) {
    story.pos(byId[fx.id], t, a5);
    let sx, sy, sz;
    if (s.src) { story.pos(byId[s.src], t, c5); sx = c5[0] - 1.4 - 0.8 * s.slot; sy = c5[1] - 0.55 - 0.32 * s.slot; sz = c5[2] + 0.3; }
    else { const th = s.ph, R0 = 12 + hash(s.slot * 7.3) * 10; sx = a5[0] - Math.abs(Math.cos(th)) * R0 - 4; sy = a5[1] + Math.sin(th * 1.7) * R0 * 0.45; sz = a5[2] + Math.sin(th) * R0 * 0.7 - 2; }
    const amp = 2.4 * Math.sin(Math.PI * e) * (0.6 + 0.6 * hash(s.slot * 2.1 + s.si)), an = s.ph + 4.2 * e;
    out[0] = mix(sx, a5[0], e) + 0.6 * amp * Math.sin(an * 0.7); out[1] = mix(sy, a5[1], e) + amp * Math.cos(an); out[2] = mix(sz, a5[2], e) + amp * Math.sin(an);
    return out;
  }

  // 片尾沿用同一批彗星的投影坐标，星点离队时带着原来的速度。
  const drift = (m, tau) => ((m.x0 + m.dv * tau) % 100 + 100) % 100;
  function fleetSeeds(t) {
    const projectAt = (m, at) => {
      const point = [];
      return project(story.camAt(at), drift(m, story.tailClock(at)) - 62, m.y, m.z, point) ? point : null;
    };
    return FLEET.flatMap(m => {
      const a = projectAt(m, t), b = projectAt(m, t - 0.05);
      if (!a || !b || a[0] < 0 || a[0] > W || a[1] < 0 || a[1] > H) return [];
      return [{ x: a[0], y: a[1], vx: (a[0] - b[0]) * 20, vy: (a[1] - b[1]) * 20, color: m.hex }];
    });
  }
  if (story.layout.merge_scatter) for (const f of story.fx.filter(e => e.type === 'scatter')) {
    const arrivals = story.fx.filter(e => e.type === 'merge' && e.id === f.id && e.t <= f.t1 - 0.5 && e.t >= f.t - 3 * story.bar);
    f.arrivals = arrivals.map(e => e.t);
  }
  function draw(ctx, cam, t, st) {
    const { V } = st, out = { heads: {}, ranks: {}, leader: null, sparks: [] };
    if (t < T.in - 1.2 || t > T.end) return out;
    const vk = clamp(Math.abs(V) / story.V0, 0.3, 5), Dt = story.fwdAt(t), tau = story.tailClock(t);
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';

    // ── 没有名字的小彗星
    const day = story.dayAt(t), surge = story.fx.find((f) => f.type === 'surge');
    const sk = surge ? smooth(prog(t, surge.t, surge.t + story.bar)) : 0;
    const pv = t < T.rw1 ? smooth(prog(t, T.in - 0.4, T.in + 0.5)) : 0; // 开场：全年走完时的样子，要丰富
    const rewind = reverse ? smooth(prog(t, T.rw0, T.rw1)) * (1 - smooth(prog(t, T.rw1, T.rw1 + 0.5))) : 0;
    const fleetAlpha = (st.depart ?? 1) * (story.layout.fleet_entry ? smooth(prog(t,T.dive+0.54,T.in)) : 1);
    for (let j = 0; j < minis.length; j++) {
      const m = minis[j];
      let a = clamp((day - m.day) / 2) * 0.55;
      if (a <= 0) continue;
      const u = ((m.x0 + m.dv * tau + sk * (t - (surge ? surge.t : 0)) * (1 + hash(j * 2.2) * 2)) % 88 + 88) % 88;
      a *= smooth(Math.min(u, 88 - u) / 8);
      small(ctx, cam, u - 56 - rewind * 23, m.y, m.z, (1.5 + Math.abs(m.dv)) * vk * (1 + sk * 2 + pv), rgb(MINI[m.domain] || MINI.other), a * (1 + sk * 1.3 + pv * 1.1) * fleetAlpha, 1 + pv * 0.3);
    }
    const fk = Math.max(pv, sk);
    if (fk > 0.01) for (const m of FLEET) {
      const a = clamp((day - m.day) / 6) * fk;
      if (a <= 0) continue;
      const u = drift(m, tau);
      medium(ctx, cam, u - 62 - rewind * 37, m.y, m.z, (2.6 + 1.4 * m.size) * clamp(vk, 0.6, 2.2), m, a * smooth(Math.min(u, 100 - u) / 9) * fleetAlpha, tau);
    }

    // ── 有名字的彗星：先算谁在前
    const live = [];
    for (const tr of tracks) {
      story.pos(tr, t, a5);
      if (a5[4] < 0.02) continue;
      live.push({ tr, x: a5[0], y: a5[1], z: a5[2], e: a5[3], v: a5[4] * fleetAlpha, retired: story.retiredAt(tr, t) });
    }
    live.filter((c) => !c.retired && c.v > 0.6).sort((a, b) => b.x - a.x).forEach((c, r) => { c.rank = r; out.ranks[c.tr.id] = r; if (r === 0) out.leader = c.tr.id; });
    for (const c of live) {
      const tr = c.tr, col = tr.rgb;
      if (!project(cam, c.x, c.y, c.z, p)) continue;
      const hx = p[0], hy = p[1], depth = p[2], sc = scaleAt(cam, depth), f = fog(depth) * c.v, es = 0.55 + 0.6 * c.e;
      // 运动方向在屏幕上的角度，标签跟着它微微倾斜
      project(cam, c.x + 1, c.y, c.z, q); const ang = Math.atan2(q[1] - hy, q[0] - hx);
      // 拖尾光粒
      const n = Math.round((520 + 760 * c.e) * (tr.star ? 1.4 : 1) * clamp(sc, 0.45, 1.6));
      for (let j = 0; j < n; j++) {
        const ph = tau / TAIL + j / n, cyc = Math.floor(ph), age = (ph - cyc) * TAIL, k = age / TAIL;
        if (t - age < T.in) continue;
        story.wakeAt(tr,t,age,c.x,b5,Dt);
        if (b5[4] < 0.05) continue;
        const seed = j * 12.9898 + cyc * 78.233, th = hash(seed) * 6.283, rad = (0.025 + 0.4 * Math.pow(k, 0.8)) * Math.pow(hash(seed + 1), 0.8) * (0.5 + 0.6 * c.e) * (tr.star ? 1.5 : 1);
        if (!project(cam, b5[0], b5[1] + Math.cos(th) * rad, b5[2] + Math.sin(th) * rad * 0.6, q)) continue;
        if (q[0] < -20 || q[0] > W + 20 || q[1] < -20 || q[1] > H + 20) continue;
        const al = Math.pow(1 - k, 1.35) * (0.25 + 0.75 * hash(seed + 2 + Math.floor(t * 13))) * f * (0.6 + 0.5 * c.e);
        const s = clamp(sc * (1.9 - 0.8 * k) * (0.5 + hash(seed + 3) * 0.9), 0.9, 2.5);
        ctx.globalAlpha = Math.min(1, al); ctx.fillStyle = k < 0.1 ? '#ffffff' : k < 0.3 ? rgba(col.map((v) => Math.round(mix(255, v, (k - 0.1) / 0.2))), 1) : tr.color;
        ctx.fillRect(q[0] - s / 2, q[1] - s / 2, s, s);
      }
      // 亮芯后面的一小段实线
      story.wakeAt(tr,t,0.3,c.x,b5,Dt);
      if (b5[4] > 0.05 && project(cam, b5[0], b5[1], b5[2], q)) {
        const gr = ctx.createLinearGradient(hx, hy, q[0], q[1]); gr.addColorStop(0, `rgba(255,255,255,${0.95 * f})`); gr.addColorStop(0.35, rgba(col, 0.7 * f)); gr.addColorStop(1, rgba(col, 0));
        ctx.globalAlpha = 1; ctx.strokeStyle = gr; ctx.lineWidth = clamp(4.2 * sc * es, 1.2, 7); ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(q[0], q[1]); ctx.stroke();
      }
      // 亮芯和十字星芒
      const fl = flareOf(tr, t) + (c.rank === 0 ? 0.3 : 0) + (tr.star ? 0.5 + 0.25 * Math.sin(t * 23) : 0), tw = 0.92 + 0.08 * Math.sin(t * 9 + tr.i * 2);
      const age = t - tr.bornT;
      const impact = tr.lunge ? smooth(prog(age,-0.48,0)) * (1-smooth(prog(age,0,1.8))) : 0;
      const gs = 78 * sc * es * (1 + 0.42 * Math.min(fl, 6)) * tw * (1 + 0.14 * impact);
      if (impact > 0) {
        ctx.save(); ctx.translate(hx,hy); ctx.rotate(ang);
        // 强光从航道后方拉出，抵达后红色光尘沿航向散开。
        const burst = prog(age,0,1.36), radius = 1-Math.exp(-4.1*burst);
        const wake = ctx.createLinearGradient(-820,0,0,0);
        wake.addColorStop(0,rgba(col,0)); wake.addColorStop(0.8,rgba(col,0.56)); wake.addColorStop(1,'#fff6e9');
        for (let j=0;j<190;j++) {
          const dir = hash(j*3.1)*6.283, seed = hash(j*5.8+1);
          const d = (85+seed*445)*radius;
          const dx = d*Math.cos(dir), dy = 0.77*d*Math.sin(dir);
          ctx.globalAlpha = impact * (1-burst) * (0.28+seed*0.71);
          ctx.strokeStyle = j%5 ? tr.color : '#fff6e9'; ctx.lineWidth = 0.65+seed*1.85;
          ctx.beginPath(); ctx.moveTo(dx,dy); ctx.lineTo(dx*(0.85+0.14*radius),dy*(0.85+0.14*radius)); ctx.stroke();
        }
        for (let j=0;j<26;j++) {
          ctx.strokeStyle = wake; ctx.lineWidth = 1+hash(j)*3;
          ctx.globalAlpha = impact*(0.17+0.38*hash(j*6.2))*(1-burst);
          ctx.beginPath(); ctx.moveTo(-820,(hash(j*3.8)-0.5)*98); ctx.lineTo(0,0); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.globalAlpha = Math.min(1, f * (0.75 + 0.25 * c.e)); ctx.drawImage(glow(tr.color), hx - gs / 2, hy - gs / 2, gs, gs);
      if (fl > 0.9) { const g2 = gs * (1.4 + 0.5 * Math.min(fl, 5)); ctx.globalAlpha = Math.min(0.75, 0.2 * fl) * f * (1 - 0.56 * impact); ctx.drawImage(glow(tr.color), hx - g2 / 2, hy - g2 / 2, g2, g2); }
      const sv = (84 + 150 * Math.min(fl, 6)) * sc * es * tw, sh = (50 + 100 * Math.min(fl, 6)) * sc * es * tw, th2 = clamp(2.6 * sc * es, 1.5, 5);
      ctx.globalAlpha = Math.min(1, f * (0.55 + 0.35 * fl));
      ctx.drawImage(spike, hx - sh, hy - th2 / 2, sh * 2, th2);
      ctx.save(); ctx.translate(hx, hy); ctx.rotate(Math.PI / 2); ctx.drawImage(spike, -sv, -th2 / 2, sv * 2, th2); ctx.restore();
      ctx.globalAlpha = f; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx, hy, clamp(2.6 * sc * es, 1.2, 6), 0, 6.3); ctx.fill();
      out.heads[tr.id] = { x: hx, y: hy, sc, depth, ang, e: c.e, v: c.v, f, retired: c.retired, rank: c.rank, tr };
    }

    // ── 动效
    for (const fx of story.fx) {
      const dt = t - fx.t;
      if (fx.type === 'ring') {
        const h = out.heads[fx.id]; if (!h || dt < 0 || dt > 1.2) continue;
        const u = dt / 1.2;
        softRing(ctx, h.x, h.y, (14 + 100 * easeOut(u)) * h.sc, (4 + 10 * (1 - u)) * h.sc, fx.lead ? [255, 255, 255] : h.tr.rgb, Math.pow(1 - u, 1.3) * h.f);
      } else if (fx.type === 'shock') {
        const h = out.heads[fx.id] || { x: cam.cx, y: cam.cy }; if (dt < 0 || dt > 1.5) continue;
        for (const [d0, w] of [[0, 1], [0.16, 0.5]]) {
          const u = (dt - d0) / 1.3; if (u < 0 || u > 1) continue;
          softRing(ctx, h.x, h.y, 30 + 1750 * easeOut(u), 10 + 46 * u, [205, 222, 255], Math.pow(1 - u, 1.8) * 0.7 * w);
        }
      } else if (fx.type === 'nova') {
        // 爆发：中心一团强光，一圈柔边的冲击环，向外飞散的光丝（有快有慢、成簇），最后留一团慢慢散开的余晖
        const dur = 3.6; if (dt < 0 || dt > dur) continue;
        const tr = byId[fx.id], u = dt / dur, col = tr.rgb;
        story.pos(tr, fx.free ? fx.t : t, a5);
        const cx = a5[0] - (fx.free ? dt * 1.6 : 0), cy = a5[1], cz = a5[2];
        if (!project(cam, cx, cy, cz, p)) continue;
        const X = p[0], Y = p[1], sc = scaleAt(cam, p[2]), px = cam.f / p[2];
        const grow = 1 - Math.exp(-4.2 * u), Rw = 5.2 * fx.k;
        const ag = clamp(1 - u * 1.1); // 余晖
        const s0 = (2.2 * Rw * grow + 1) * px;
        ctx.globalAlpha = 0.3 * ag; ctx.drawImage(glow(tr.color), X - s0, Y - s0, s0 * 2, s0 * 2);
        if (u < 0.22) { const s = (400 * fx.k * (1 - u / 0.22) + 80) * sc; ctx.globalAlpha = Math.min(1, 1.2 * (1 - u / 0.22)); ctx.drawImage(glow('#ffffff'), X - s / 2, Y - s / 2, s, s); ctx.drawImage(glow(tr.color), X - s, Y - s, s * 2, s * 2); }
        softRing(ctx, X, Y, Rw * 1.15 * easeOut(u * 1.5) * px, (0.5 + 1.3 * u) * px, col, Math.pow(clamp(1 - u * 1.25), 1.6) * 0.8);
        const n = Math.round(1100 * fx.k), fade = clamp(1.15 - u * 1.15);
        for (let j = 0; j < n; j++) {
          const s1 = j * 3.17 + fx.t, cz1 = hash(s1) * 2 - 1, th = hash(s1 + 1) * 6.283, sr = Math.sqrt(1 - cz1 * cz1);
          const dx = sr * Math.cos(th), dy = sr * Math.sin(th), dz = cz1;
          // 成簇：把方向分成若干格，有的格密有的格空
          const cell = hash(Math.floor(th * 2.2) * 7.1 + Math.floor((cz1 + 1) * 3) * 13.3 + fx.t);
          if (cell < 0.3 && hash(s1 + 9) < 0.75) continue;
          const spd = 0.25 + 0.95 * Math.pow(hash(s1 + 2), 0.6) * (0.7 + 0.6 * cell), d1 = Rw * spd * grow, len = Rw * spd * (0.34 * Math.exp(-3.5 * u) + 0.02);
          if (!project(cam, cx + dx * d1, cy + dy * d1, cz + dz * d1, q)) continue;
          const x1 = q[0], y1 = q[1];
          if (!project(cam, cx + dx * (d1 - len), cy + dy * (d1 - len), cz + dz * (d1 - len), q)) continue;
          const al = fade * (0.3 + 0.7 * hash(s1 + 3 + Math.floor(t * 9))) * (dz > 0 ? 1 : 0.6), white = hash(s1 + 5) < 0.3;
          const gr = ctx.createLinearGradient(x1, y1, q[0], q[1]); gr.addColorStop(0, white ? `rgba(255,255,255,${al})` : rgba(col, al)); gr.addColorStop(1, rgba(col, 0));
          ctx.globalAlpha = 1; ctx.strokeStyle = gr; ctx.lineWidth = clamp(sc * (1 + 1.4 * hash(s1 + 4)), 0.8, 2.6); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(q[0], q[1]); ctx.stroke();
          if (hash(s1 + 6) < 0.12) { const g1 = 7 * sc + 4; ctx.globalAlpha = al * 0.5; ctx.drawImage(glow(tr.color), x1 - g1, y1 - g1, g1 * 2, g1 * 2); }
        }
      } else if (fx.type === 'gather') {
        if (t < fx.t || t > fx.t1 + 0.1) continue;
        for (const s of fx.sparks) {
          const u = (t - s.ts) / s.dur; if (u <= 0 || u >= 1) continue;
          const e = Math.pow(u, 1.7), hex = s.src ? byId[s.src].color : MINI.work;
          let ok = true; const pts = [];
          for (let k = 0; k < 9 && ok; k++) { const ek = Math.pow(Math.max(0, u - k * 0.03), 1.7); sparkAt(fx, s, t, ek, c5); ok = project(cam, c5[0], c5[1], c5[2], q); pts.push([q[0], q[1], q[2]]); }
          if (!ok) continue;
          const f = fog(pts[0][2]) * smooth(clamp(u * 5)), sc = scaleAt(cam, pts[0][2]);
          for (let k = 0; k < pts.length - 1; k++) { ctx.globalAlpha = f * Math.pow(1 - k / 8, 1.6) * 0.9; ctx.strokeStyle = k === 0 ? '#ffffff' : hex; ctx.lineWidth = clamp(2.8 * sc * (1 - k / 10), 0.8, 3.2); ctx.beginPath(); ctx.moveTo(pts[k][0], pts[k][1]); ctx.lineTo(pts[k + 1][0], pts[k + 1][1]); ctx.stroke(); }
          const g1 = (16 + 10 * e) * sc + 6; ctx.globalAlpha = f; ctx.drawImage(glow(hex), pts[0][0] - g1, pts[0][1] - g1, g1 * 2, g1 * 2);
          if (s.name) out.sparks.push({ x: pts[0][0], y: pts[0][1], name: s.name, color: hex, a: f * clamp(1.15 - e * 1.6), sc });
        }
      } else if (fx.type === 'merge') {
        const lead = 0.6, h = out.heads[fx.id];
        if (dt > 0 && dt < 0.6 && h) { const u = dt / 0.6; softRing(ctx, h.x, h.y, (10 + (fx.small ? 30 : 50) * easeOut(u)) * h.sc, (2.5 + 5 * (1 - u)) * h.sc, fx.tint ? rgb(fx.tint) : h.tr.rgb, Math.pow(1 - u, 1.5) * 0.8 * h.f); }
        if (dt < -lead || dt > 0) continue;
        const tr = byId[fx.id]; story.pos(tr, t, a5); if (a5[4] < 0.3) continue;
        const u = 1 + dt / lead, w = 1 - u * u, sg = hash(fx.t * 3.3) < 0.5 ? 1 : -1, col = fx.tint ? rgb(fx.tint) : tr.rgb;
        small(ctx, cam, a5[0] - 11 * w, a5[1] + sg * 2.4 * w * (1 - 0.4 * u), a5[2] - 3.5 * w, 2.6 * (0.4 + w), col, 0.4 + 0.6 * u, fx.small ? 1 : 1.5);
      } else if (fx.type === 'swarm') {
        if (t < fx.t || t > fx.t1) continue;
        const to = byId[fx.to]; story.pos(to, fx.t1, a5);
        const w = Math.pow(prog(t, fx.t1 - story.bar * 0.75, fx.t1), 2.4), ain = smooth(prog(t, fx.t, fx.t + story.bar * 0.5));
        for (let j = 0; j < 34; j++) {
          const f1 = 0.7 + hash(j * 1.3) * 1.6, ph = hash(j * 2.7) * 6.28;
          const x = a5[0] + 2 + 6.5 * Math.sin(t * f1 * 0.9 + ph) * Math.cos(t * 0.37 * f1 + j), y = a5[1] + 0.4 + 3.2 * Math.sin(t * f1 * 1.3 + ph * 2) * Math.sin(t * 0.53 + j * 2), z = a5[2] + 3 * Math.cos(t * f1 + ph * 3);
          const flick = hash(j * 5.1 + Math.floor(t * 7)) > 0.25 ? 1 : 0.25;
          small(ctx, cam, mix(x, a5[0], w), mix(y, a5[1], w), mix(z, a5[2], w), w > 0.05 ? w * 2.4 : 0, [226, 200, 150], ain * (0.6 + 0.4 * w) * flick, 1 + w * 0.5);
        }
      } else if (fx.arrivals?.length) {
        // 每次合入都从亮芯分出一束，先伴飞，再展开并收回。
        const h = out.heads[fx.id];
        if (!h || t < fx.arrivals[0] || t > fx.t1) continue;
        const tr = h.tr; story.pos(tr, t, a5);
        fx.arrivals.forEach((arrival, j) => {
          const age = t - arrival, end = fx.t1 - 0.08 * (j % 3);
          if (age < 0 || t > end) return;
          const settle = smooth(prog(t, end - 0.89, end));
          const launch = smooth(prog(age, 0, 0.78)) * (1 - settle);
          const spread = smooth(prog(t, fx.t - 1.1, fx.t + 0.58));
          for (let k = 0; k < 2; k++) {
            const angle = j * 2.4 + Math.PI * k + age * 0.51;
            const r = launch * (0.36 + spread * (1.55 + 0.74 * hash(j + 4.3)));
            const x = a5[0] + launch * mix(-0.7 - 0.3 * j, 0.6 + 1.55 * hash(j * 3.4 + k), spread);
            const y = a5[1] + r * Math.sin(angle), z = a5[2] + r * Math.cos(angle);
            const a = launch * (0.55 + 0.45 * spread) * h.f;
            if (project(cam, x, y, z, q)) {
              ctx.strokeStyle = tr.color; ctx.lineWidth = 1.1; ctx.globalAlpha = 0.2 * a;
              ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(q[0], q[1]); ctx.stroke();
              ctx.globalAlpha = a; ctx.drawImage(glow(tr.color), q[0] - 12, q[1] - 12, 24, 24);
            }
            small(ctx, cam, x, y, z, (0.6 + spread * 1.4) * launch, tr.rgb, a, 1.35);
          }
        });
      } else if (fx.type === 'team' || fx.type === 'fan' || fx.type === 'scatter') {
        const end = fx.type === 'fan' ? T.end : fx.t1; if (t < fx.t || t > end) continue;
        const tr = byId[fx.id]; story.pos(tr, t, a5); if (a5[4] < 0.3) continue;
        const n = fx.type === 'scatter' ? 10 : fx.type === 'team' ? 5 : 6;
        const col = fx.type === 'team' ? [228, 140, 110] : tr.rgb;
        const open = fx.type === 'scatter' ? smooth(prog(t, fx.t, fx.t + 0.5)) * (1 - smooth(prog(t, end - 0.6, end))) : easeOut((t - fx.t) / 0.8);
        const al = fx.type === 'fan' ? 1 : fx.type === 'scatter' ? 1 : 1 - smooth(prog(t, end - 0.7, end));
        for (let j = 0; j < n; j++) {
          let ox, oy, oz;
          if (fx.type === 'scatter') { const th = (j / n) * 6.283 + 0.3; ox = 1.2 + 0.8 * Math.sin(j * 2.1); oy = 2.9 * Math.sin(th); oz = 2.9 * Math.cos(th); }
          else { ox = -(1.6 + j * (fx.type === 'team' ? 1.15 : 0.95)) + 0.25 * Math.sin(t * 1.7 + j); oy = (j % 2 ? -1 : 1) * (0.75 + 0.28 * j) + 0.12 * Math.sin(t * 2.3 + j * 2); oz = (j % 3 - 1) * 0.9; }
          const x = a5[0] + ox * open, y = a5[1] + oy * open, z = a5[2] + oz * open;
          if (fx.type === 'scatter' && project(cam, x, y, z, q) && out.heads[fx.id]) { const h = out.heads[fx.id]; ctx.globalAlpha = 0.22 * open; ctx.strokeStyle = tr.color; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
          small(ctx, cam, x, y, z, (1.6 + 0.4 * (j % 3)) * vk, col, al * clamp(open * 2) * fleetAlpha, 1.25);
        }
      } else if (fx.type === 'toolspark') {
        const h = out.heads[fx.id], src = st.toolPos && st.toolPos(fx.key); if (!h || !src || dt < 0 || dt > fx.dur) continue;
        const bez = (u) => { const mx = mix(src[0], h.x, 0.5), my = Math.min(src[1], h.y) - 120, v = 1 - u; return [v * v * src[0] + 2 * v * u * mx + u * u * h.x, v * v * src[1] + 2 * v * u * my + u * u * h.y]; };
        const u = Math.pow(dt / fx.dur, 1.6), a = bez(u), b = bez(Math.max(0, u - 0.14));
        const gr = ctx.createLinearGradient(a[0], a[1], b[0], b[1]); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalAlpha = 1; ctx.strokeStyle = gr; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.drawImage(glow('#ffffff'), a[0] - 16, a[1] - 16, 32, 32);
      }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    return out;
  }

  // ── 名字和标签。字号跟远近走，方向跟飞行方向微微倾斜；互相压住时后面的那个变淡。
  //    名字下面挂的是功能：新的从下面跳上来，挂满三个以后最上面的让位；刚挂上的那个后面跟一小句效果。
  //    名字上面闪一下的是专业术语，同时记进右上角的技术栈。
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const feats = {}, techs = {};
  for (const tr of tracks) {
    feats[tr.id] = story.nodes.filter((n) => n.type === 'feature' && !n.card && n.id === tr.id);
    techs[tr.id] = story.nodes.filter((n) => n.type === 'tech' && n.id === tr.id);
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  const P = H > W, FSB = P ? 40 : 27; // 竖版：字大三成，标签在彗星下方
  function labels(ctx, t, info, focus) {
    const owns = (h) => story.stats.some((o) => o.id === h.tr.id && t >= o.t0 && t <= o.t1); // 正在亮大数字的那颗先排，别的让它
    const placed = [], hs = Object.values(info.heads).sort((a, b) => owns(b) - owns(a) || (b.tr.id === focus) - (a.tr.id === focus) || (a.rank ?? 9) - (b.rank ?? 9));
    const A = info.alpha ?? 1, rev = t < story.T.rw1, dNow = story.dayAt(t); // 开头的预览和倒回：标签按日期显示，日期往回走，标签一个个摘掉
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    if (compact) compact(ctx, t, info);
    for (const h of compact ? [] : hs) {
      const tr = h.tr, ls = clamp(0.2 + 0.8 * Math.pow(Math.max(h.sc, 0.05), 0.75), 0.5, 1.36), fs = FSB * ls * (0.86 + 0.14 * Math.min(1.2, h.e)); // 字号跟远近连续变化，不取整、不硬截
      const q = story.quietAt(tr.id, t);
      let a = h.v * clamp(h.f * 1.25) * (h.retired ? 0.5 : 1) * A * mix(1, 0.3, q);
      // 横版：标签在彗星右边。竖版：斜着飞时在彗星下方，接近垂直向上飞时挪到右边（下方是它自己的尾巴），两种位置之间连续过渡
      const sideW = P ? smooth(clamp((Math.abs(Math.sin(h.ang)) - 0.72) / 0.2)) : 1;
      let x0 = mix(h.x - fs * 0.5, h.x + (16 + 12 * h.e) * h.sc + 6, sideW); const y0 = mix(h.y + fs * 1.75 + 16 * h.sc, h.y, sideW);
      ctx.font = `700 ${fs}px "Han Demo"`;
      // 领跑的标记：text.hud.lead 写成一组词时，是 Claude Code 思考时的那种提示（前面一个转动的星号），每一镜换一个
      // text.hud.lead 写成一组词时：名字前面不放名次，领跑的那颗在名字下面多一行 Claude Code 思考时的提示词（每一镜换一个）；
      // 写成一个词时沿用旧样式：名字前面是「领跑、#2、#3」
      const verbs = Array.isArray(text.hud.lead) ? text.hud.lead : null, vb = verbs && h.rank === 0 && !h.retired && q < 0.5 ? verbs[Math.max(0, story.shotAt(t)) % verbs.length] : null;
      const chip = verbs || q > 0.5 ? null : !h.retired && h.rank != null && h.rank < 3 ? (h.rank === 0 ? text.hud.lead : '#' + (h.rank + 1)) : null;
      const cw = chip ? fs * (h.rank === 0 ? 1.62 : 1.2) : 0, above = !!verbs, vrow = vb ? fs * 0.86 : 0;
      const nw = ctx.measureText(tr.name).width;
      const mine = feats[tr.id], shownN = rev ? mine.filter((n) => n.day <= dNow).length : mine.filter((n) => t >= n.t).length, lastT = rev ? -99 : shownN ? mine[shownN - 1].t : -99;
      const hold = story.bar * 7, stackA = shownN ? (rev ? 1 : 1 - smooth(prog(t, lastT + hold, lastT + hold + story.bar))) * (1 - q) : 0; // 很久没有新功能就收起来
      const rows = stackA > 0.02 ? Math.min(3, shownN) : 0;
      // 大数字是标签的一部分：排在名字下面、功能上面，出现时把功能往下推
      const stt = story.stats.find((o) => o.id === tr.id && t >= o.t0 && t <= o.t1), su = stt ? smooth(prog(t, stt.t0, stt.t0 + 0.3)) * (1 - smooth(prog(t, stt.t1 - 0.28, stt.t1))) : 0, srow = su * fs * (P ? 2.9 : 2.2);
      let fw = 0;
      if (rows) { ctx.font = `600 ${r2(fs * 0.62)}px "Han Demo"`; for (let i = Math.max(0, shownN - 3); i < shownN; i++) fw = Math.max(fw, ctx.measureText((mine[i].tag || '') + mine[i].text).width + fs * 1.1); ctx.font = `700 ${r2(fs)}px "Han Demo"`; }
      if (P) { // 靠右时往左收，不出画面：把术语和大数字的宽度也算上
        let tw = 0; ctx.font = `600 ${r2(fs * 0.56)}px "Mono Demo", "Han Demo"`;
        for (const n of techs[tr.id]) if (t >= n.t && t < n.until) tw = Math.max(tw, ctx.measureText(n.text).width + fs * 0.9);
        if (stt) { ctx.font = `700 ${r2(fs * 1.85)}px "Mono Demo", "Han Demo"`; tw = Math.max(tw, ctx.measureText(stt.value).width + fs * 0.4); }
        ctx.font = `700 ${r2(fs)}px "Han Demo"`;
        x0 = clamp(x0, 24, Math.max(24, W - 30 - Math.max(cw + nw, fw, tw)));
      }
      const box = [x0 - 4, y0 - fs * (above ? 1.35 : 0.75), x0 + Math.max(cw + nw, fw) + 16, y0 + fs * ((above ? 0.6 : 1.25) + rows * 0.95) + vrow + srow];
      if (box[1] > (P ? 1440 : 850) || h.x < -40 || h.x > W + 20) continue;
      const zone = P ? box[1] < 260 || (box[0] < 700 && box[1] < 480) || (box[2] > 540 && box[3] > 1360) : (box[0] < 600 && box[1] < 180 + story.hudRows * 40) || (box[2] > 1480 && box[1] < 400);
      if (zone && !owns(h)) a *= 0.12; // 文字区（横版是左上和右上；竖版是顶部、右下和字幕上方）里的标签变淡，正在亮大数字的那颗除外
      let hit = false; for (const b of placed) if (box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]) hit = true;
      if (hit) a *= 0.14; else placed.push(box);
      if (a < 0.03) continue;
      ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(P ? 0 : clamp(h.ang * 0.35, -0.09, 0.09)); ctx.translate(-h.x, -h.y);
      ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 1;
      let x = x0;
      if (chip) {
        ctx.globalAlpha = a; ctx.fillStyle = CHIP[h.rank][0]; rr(ctx, x, y0 - fs * 0.36, cw, fs * 0.72, fs * 0.36); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = CHIP[h.rank][1]; ctx.font = `700 ${r2(fs * 0.5)}px "Han Demo"`; ctx.textAlign = 'center'; ctx.fillText(chip, x + cw / 2, y0 + 1); ctx.textAlign = 'left'; ctx.shadowBlur = 8;
        x += cw + fs * 0.28;
      }
      ctx.globalAlpha = a; ctx.font = `700 ${fs}px "Han Demo"`; ctx.fillStyle = h.retired ? '#aab4c8' : '#f6f8fc'; ctx.fillText(tr.name, x, y0 + 1);
      ctx.font = `500 ${r2(fs * 0.56)}px "Han Demo"`; ctx.fillStyle = tr.color; ctx.globalAlpha = a * 0.92; if ('letterSpacing' in ctx) ctx.letterSpacing = '1px';
      ctx.fillText(tr.sub || '', x, above ? y0 - fs * 0.9 : y0 + fs * 0.92);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      let du = 0;
      if (tr.desc && tr.bornT != null && t >= tr.bornT && t < tr.bornT + story.bar * 2.2) { // 刚出现时，名字后面跟一句「它是什么」（竖版放在名字下面一行，这时思考词先让开）
        du = smooth(prog(t, tr.bornT + 0.25, tr.bornT + 0.7)) * (1 - smooth(prog(t, tr.bornT + story.bar * 1.8, tr.bornT + story.bar * 2.2)));
        const dx = P ? x : x + nw + fs * 0.7, dy = P ? y0 + fs * 0.96 : y0 + 2;
        if (!P) { ctx.globalAlpha = a * du * 0.6; ctx.fillStyle = tr.color; ctx.fillRect(dx - fs * 0.42, y0, fs * 0.26, 2); }
        ctx.globalAlpha = a * du * 0.95; ctx.font = `500 ${r2(fs * 0.62)}px "Han Demo"`; ctx.fillStyle = '#dfe6f2';
        ctx.save(); ctx.beginPath(); ctx.rect(dx, dy - fs, 700 * du, fs * 2); ctx.clip(); ctx.fillText(tr.desc, dx, dy); ctx.restore();
      }
      if (vb) { // 思考词：转动的星号加一个词
        ctx.globalAlpha = a * (P ? 1 - du : 1); ctx.font = `700 ${r2(fs * 0.54)}px "Mono Demo", "Segoe UI Symbol"`; ctx.fillStyle = '#ff9d7c';
        ctx.fillText(SPIN[Math.floor(t / 0.12) % SPIN.length], x, y0 + fs * 0.95); ctx.fillStyle = '#ffcdb9';
        ctx.fillText(vb, x + ctx.measureText('✻ ').width, y0 + fs * 0.95);
      }
      if (su > 0.02) {
        const sy = y0 + fs * (above ? 1.12 : 1.86) + vrow + fs * 0.74, settle = prog(t, stt.t0, stt.t0 + 0.22);
        const val = [...stt.value].map((ch, i) => (/\d/.test(ch) && settle < 1 - i * 0.04 ? String(Math.floor(hash(i * 7.7 + Math.floor(t * 30)) * 10)) : ch)).join('');
        ctx.globalAlpha = a * su; ctx.font = `700 ${r2(fs * 1.85)}px "Mono Demo", "Han Demo"`; ctx.fillStyle = `rgb(${tr.rgb.map((v) => Math.floor(mix(v, 255, 0.35)))})`;
        ctx.fillText(val, x, sy); const vw = ctx.measureText(val).width;
        ctx.font = `500 ${r2(fs * 0.64)}px "Han Demo"`; ctx.fillStyle = 'rgba(222,230,242,0.86)'; if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
        if (P) ctx.fillText(stt.label, x + 2, sy + fs * 1.25); else ctx.fillText(stt.label, x + vw + fs * 0.55, sy + fs * 0.44);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      }
      if (!hit && rows) { // 功能：挂在名字下面的一摞
        const tf = r2(fs * 0.62), rh = fs * 0.98, u = back(prog(t, lastT, lastT + 0.34)), us = smooth(prog(t, lastT, lastT + 0.3));
        const off = Math.max(0, shownN - 3);
        for (let i = Math.max(0, off - 1); i < shownN; i++) {
          const n = mine[i], isNew = i === shownN - 1;
          const slot = i - off + (shownN > 3 ? 1 - us : 0);
          const fa = a * stackA * (isNew ? clamp(us * 1.5) : slot < 0 ? clamp(1 + slot * 1.4) : mix(0.62, 1, clamp(1 - (shownN - 1 - i) * 0.5)));
          if (fa < 0.02) continue;
          const ty = y0 + fs * (above ? 1.12 : 1.86) + vrow + srow + slot * rh + (isNew ? (1 - u) * rh * 1.4 : 0), col = n.tint || tr.color;
          ctx.font = `700 ${r2(tf * 0.82)}px "Han Demo"`; const tagw = n.tag ? ctx.measureText(n.tag).width + tf * 0.7 : 0;
          ctx.globalAlpha = fa; ctx.shadowBlur = 0;
          if (n.tag) { ctx.fillStyle = col; rr(ctx, x, ty - tf * 0.6, tagw, tf * 1.2, tf * 0.28); ctx.fill(); ctx.fillStyle = '#10141c'; ctx.textAlign = 'center'; ctx.fillText(n.tag, x + tagw / 2, ty + 1); ctx.textAlign = 'left'; }
          ctx.shadowBlur = 8; ctx.font = `600 ${tf}px "Han Demo"`; ctx.fillStyle = '#eef2f8'; ctx.fillText(n.text, x + tagw + tf * 0.4, ty + 1);
          if (isNew && n.effect) { // 效果：刚挂上的功能后面跟一小句，停一小节多
            let nx = x + tagw + tf * 0.4 + ctx.measureText(n.text).width + tf * 0.7, ey = ty;
            ctx.font = `500 ${r2(tf * 0.92)}px "Han Demo"`;
            const ew = ctx.measureText(n.effect).width;
            if (nx + ew > W - 50) { nx = Math.max(24, Math.min(x + tagw + tf * 0.9, W - 30 - ew)); ey = ty + rh * 0.92; } // 右边放不下就折到下一行，再放不下往左收
            const eu = smooth(prog(t, n.t + 0.3, n.t + 0.62)) * (1 - smooth(prog(t, n.t + story.bar * 1.7, n.t + story.bar * 2)));
            if (eu > 0.02) {
              ctx.globalAlpha = fa * eu * 0.55; ctx.fillStyle = col; ctx.fillRect(nx - tf * 0.38, ey - 1, tf * 0.24, 2);
              ctx.globalAlpha = fa * eu * 0.92; ctx.font = `500 ${r2(tf * 0.92)}px "Han Demo"`; ctx.fillStyle = '#d9e2f0';
              ctx.save(); ctx.beginPath(); ctx.rect(nx, ey - tf, 760 * eu, tf * 2); ctx.clip(); ctx.fillText(n.effect, nx, ey + 1); ctx.restore();
            }
          }
        }
      }
      // 专业术语：名字上方的等宽小标签，闪现一小节多
      if (!hit && q < 0.5) techs[tr.id].filter((n) => t >= n.t && t < n.until).slice(-2).forEach((n, i) => {
        const u = back(prog(t, n.t, n.t + 0.3)) * (1 - smooth(prog(t, n.until - 0.4, n.until))), tf = r2(fs * 0.56), ty = y0 - fs * ((above ? 1.82 : 1.12) + i * 0.86) - (1 - clamp(u)) * 8;
        ctx.font = `600 ${tf}px "Mono Demo", "Han Demo"`; const w = ctx.measureText(n.text).width + tf * 1.5;
        ctx.globalAlpha = a * clamp(u) * 0.9; ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(8,16,28,0.72)'; rr(ctx, x, ty - tf * 0.72, w, tf * 1.44, tf * 0.3); ctx.fill();
        ctx.strokeStyle = TECH; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = TECH; ctx.beginPath(); ctx.moveTo(x + tf * 0.5, ty - tf * 0.26); ctx.lineTo(x + tf * 0.76, ty); ctx.lineTo(x + tf * 0.5, ty + tf * 0.26); ctx.lineTo(x + tf * 0.24, ty); ctx.fill();
        ctx.fillStyle = '#e6fbff'; ctx.fillText(n.text, x + tf * 1.05, ty + 1);
      });
      ctx.restore();
    }
    // 汇入的光点带着的名字
    ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 6;
    for (const s of info.sparks) {
      if (s.a * A < 0.05) continue;
      const tf = r2(clamp(17 * s.sc, 13, 20));
      ctx.globalAlpha = s.a * A; ctx.font = `600 ${tf}px "Han Demo"`; ctx.fillStyle = '#f2f5fa'; ctx.fillText(s.name, s.x + 12, s.y - 10);
    }
    ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  }
  return { draw, labels, fleetSeeds };
}
