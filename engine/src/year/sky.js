// 星空：底色、星云、远星、小星系、队伍下方的一个大星系、近处向后掠过的星尘（速度线）、四角压暗。
// 远星和星云铺满整个天球：镜头迎面、追拍、俯拍时，画面里都有东西。
// 全部由镜头和路程决定：镜头一转，远星和星云跟着转；队伍走得越快，星尘的线越长，方向和彗星的拖尾一致。
import { hash, clamp, mix, smooth, prog } from './clock.js';
import { project } from './story.js';

const BASE = '#04060d';
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export function makeSky({ W, H, palettes, clock }) {
  // ── 云的纹理：分形噪声加一点扭曲，乘上向外的衰减
  const lattice = (ix, iy, s) => { const v = Math.sin(ix * 127.1 + iy * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
  const vnoise = (x, y, s) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy); return mix(mix(lattice(ix, iy, s), lattice(ix + 1, iy, s), ux), mix(lattice(ix, iy + 1, s), lattice(ix + 1, iy + 1, s), ux), uy); };
  const fbm = (x, y, s) => { let a = 0.5, v = 0; for (let o = 0; o < 5; o++) { v += a * vnoise(x, y, s + o * 13); x *= 2.02; y *= 2.02; a *= 0.5; } return v; };
  const CN = 256;
  const clouds = [1, 2, 3].map((seed) => {
    const c = mk(CN, CN), g = c.getContext('2d'), im = g.createImageData(CN, CN);
    for (let y = 0; y < CN; y++) for (let x = 0; x < CN; x++) {
      const u = x / CN, v = y / CN, wx = fbm(u * 3 + 7, v * 3, seed + 50) - 0.5, wy = fbm(u * 3, v * 3 + 5, seed + 90) - 0.5;
      const r = Math.hypot(u - 0.5 + wx * 0.16, (v - 0.5 + wy * 0.16) * 1.25) * 2;
      const n = fbm(u * 4.2 + wx * 2.2, v * 4.2 + wy * 2.2, seed);
      const a = Math.pow(clamp(smooth(1 - r) * (0.12 + 1.35 * n * n)), 1.25);
      const o = (y * CN + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = a * 255;
    }
    g.putImageData(im, 0, 0);
    return c;
  });
  const tinted = new Map();
  const tint = (seed, color) => {
    const key = seed + color;
    if (!tinted.has(key)) { const c = mk(CN, CN), g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, CN, CN); g.globalCompositeOperation = 'destination-in'; g.drawImage(clouds[seed], 0, 0); tinted.set(key, c); }
    return tinted.get(key);
  };
  const pal = palettes.map((p) => ({ t: clock.at(p.from), colors: p.colors }));
  const dir = (az, el, out) => { out[0] = Math.sin(az) * Math.cos(el); out[1] = Math.sin(el); out[2] = -Math.cos(az) * Math.cos(el); return out; };

  // 星云：挂在天球上，分四种颜色的位置
  const blobs = Array.from({ length: 9 }, (_, i) => ({ az: -2.0 + (i + hash(i * 3.3) * 0.8) * 0.34, el: (hash(i * 7.1) - 0.5) * 0.9, size: 0.3 + hash(i * 5.7) * 0.3, slot: i % 4, seed: i % 3, a: 0.5 + hash(i * 2.9) * 0.4, rot: hash(i * 4.1) * 6.28 }));
  // 天球其余的方向（上方、下方、背后）另挂几团，不随窗口回绕
  const far = [[-0.9, -0.95, 0.44], [0.35, -1.12, 0.5], [1.5, -0.82, 0.4], [-2.2, -0.9, 0.46], [2.8, -1.0, 0.42], [-0.5, 0.95, 0.4], [1.2, 1.05, 0.46], [2.6, 0.82, 0.4], [-2.4, 0.92, 0.42], [2.0, 0.1, 0.4], [2.7, -0.3, 0.36], [3.4, 0.25, 0.42]]
    .map(([az, el, size], i) => ({ az, el, size, slot: (i + 1) % 4, seed: i % 3, a: 0.45 + hash(i * 6.1 + 3) * 0.35, rot: hash(i * 8.7) * 6.28, full: true }));
  blobs.push(...far);
  // 远星：整个天球均匀分布
  const SN = 13000, AZ0 = -2.5, AZW = 3.9;
  const stars = Array.from({ length: SN }, (_, i) => ({ az: hash(i * 1.37) * 6.2832, el: Math.asin(2 * hash(i * 2.91) - 1), s: [1, 1, 1, 1.2, 1.5, 2, 2.6][Math.floor(Math.pow(hash(i * 4.3), 1.6) * 7)], a: 0.25 + hash(i * 5.9) * 0.75, tw: 0.6 + hash(i * 6.7) * 2.2, ph: hash(i * 8.3) * 6.28, c: hash(i * 9.9) < 0.7 ? 0 : hash(i * 9.9) < 0.9 ? 1 : 2 }));
  const SC = ['#ffffff', '#bcd4ff', '#ffe2b8'];
  // 小星系
  const gal = (() => { const c = mk(128, 128), g = c.getContext('2d'); g.translate(64, 64);
    const core = g.createRadialGradient(0, 0, 0, 0, 0, 30); core.addColorStop(0, 'rgba(255,240,220,0.95)'); core.addColorStop(0.25, 'rgba(210,190,255,0.35)'); core.addColorStop(1, 'rgba(120,140,255,0)'); g.fillStyle = core; g.fillRect(-64, -64, 128, 128);
    for (let i = 0; i < 900; i++) { const arm = i % 2, r = 4 + Math.pow(hash(i * 1.1), 0.7) * 52, th = arm * Math.PI + r * 0.085 + (hash(i * 2.3) - 0.5) * 0.7; g.fillStyle = `rgba(${200 + hash(i) * 55},${200 + hash(i * 3) * 40},255,${0.5 * (1 - r / 60)})`; g.fillRect(Math.cos(th) * r, Math.sin(th) * r * 0.55, 1.1, 1.1); }
    return c; })();
  const gals = [{ az: -1.05, el: 0.34, size: 74, rot: 0.5 }, { az: -0.2, el: -0.36, size: 54, rot: 2.1 }, { az: -1.75, el: -0.2, size: 46, rot: 4.0 }, { az: 2.3, el: 0.5, size: 60, rot: 1.2 }, { az: 1.1, el: 0.9, size: 50, rot: 3.1 }];
  // 队伍下方的大星系：俯拍时铺在画面下半部
  const GB = 640;
  const galBig = (() => { const c = mk(GB, GB), g = c.getContext('2d'); g.translate(GB / 2, GB / 2); g.globalCompositeOperation = 'lighter';
    const haze = g.createRadialGradient(0, 0, 0, 0, 0, GB / 2); haze.addColorStop(0, 'rgba(255,236,210,0.9)'); haze.addColorStop(0.07, 'rgba(255,214,170,0.42)'); haze.addColorStop(0.3, 'rgba(120,140,255,0.1)'); haze.addColorStop(1, 'rgba(90,110,255,0)'); g.fillStyle = haze; g.fillRect(-GB / 2, -GB / 2, GB, GB);
    for (let i = 0; i < 16000; i++) {
      const arm = i % 3, u = Math.pow(hash(i * 1.13 + 5), 0.62), r = 10 + u * (GB / 2 - 26), spread = (hash(i * 2.37) + hash(i * 4.11) - 1) * (0.34 + 0.5 * u);
      const th = arm * 2.0944 + Math.log(r / 10) * 1.55 + spread, k = hash(i * 7.7), fade = Math.pow(1 - u, 0.8);
      g.fillStyle = k < 0.12 ? `rgba(255,170,190,${0.5 * fade})` : k < 0.5 ? `rgba(170,200,255,${0.42 * fade})` : `rgba(255,240,220,${0.36 * fade})`;
      const sz = hash(i * 9.3) < 0.04 ? 2.2 : 1.15;
      g.fillRect(Math.cos(th) * r, Math.sin(th) * r, sz, sz);
    }
    return c; })();
  const bigs = [{ az: -0.35, el: -1.12, size: 0.6, rot: 0.6, tilt: 0.62, a: 0.62 }];
  // 星尘
  const DN = 900, BOX = 170;
  const dust = Array.from({ length: DN }, (_, i) => ({ x: hash(i * 1.9) * BOX, y: hash(i * 3.7) * BOX, z: hash(i * 5.1) * BOX, a: 0.35 + hash(i * 7.3) * 0.65 }));
  const wrap = (v) => ((v % BOX) + BOX * 1.5) % BOX - BOX / 2;
  // 四角压暗
  const vig = mk(W / 4, H / 4); { const g = vig.getContext('2d'), gr = g.createRadialGradient(W / 8, H / 8, Math.min(W, H) / 8 * 0.7, W / 8, H / 8, Math.max(W, H) / 8 * 1.25); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.3, 'rgba(0,0,0,0.05)'); gr.addColorStop(0.65, 'rgba(0,0,0,0.3)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)'); g.fillStyle = gr; g.fillRect(0, 0, W / 4, H / 4); }

  const d3 = [0, 0, 0], p = [0, 0, 0], q = [0, 0, 0];
  // st: { t, D 路程, V 速度, dim 整体亮度 }
  function draw(ctx, cam, st) {
    const { t, D, V, dim = 1 } = st;
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.fillStyle = BASE; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    // 星云：相邻两套配色之间用两小节过渡
    let pi = 0; while (pi < pal.length - 1 && t >= pal[pi + 1].t + clock.bar) pi++;
    const nxt = pal[Math.min(pi + 1, pal.length - 1)];
    const wNext = pi < pal.length - 1 ? smooth(prog(t, nxt.t - clock.bar, nxt.t + clock.bar)) : 0;
    const drift = D * 0.00022;
    for (const b of blobs) {
      const wa = ((b.az - AZ0 - drift) % AZW + AZW) % AZW;
      dir(b.full ? b.az - drift : AZ0 + wa, b.el, d3);
      if (!project(cam, cam.C[0] + d3[0] * 800, cam.C[1] + d3[1] * 800, cam.C[2] + d3[2] * 800, p)) continue;
      const r = b.size * cam.f * 1.5;
      if (p[0] < -r || p[0] > W + r || p[1] < -r || p[1] > H + r) continue;
      const edge = b.full ? 1 : smooth(clamp(Math.min(wa, AZW - wa) * 3));
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(b.rot + t * 0.004);
      for (const [colors, w] of [[pal[pi].colors, 1 - wNext], [nxt.colors, wNext]]) {
        if (w < 0.01) continue;
        ctx.globalAlpha = Math.min(1, 1.15 * b.a * w * dim * edge);
        ctx.drawImage(tint(b.seed, colors[b.slot]), -r, -r, r * 2, r * 2);
        ctx.globalAlpha = Math.min(1, 0.7 * b.a * w * dim * edge);
        ctx.drawImage(tint((b.seed + 1) % 3, colors[(b.slot + 1) % 4]), -r * 0.62, -r * 0.5, r * 1.1, r * 1.1);
      }
      ctx.restore();
    }
    // 小星系
    for (const g of gals) {
      dir(AZ0 + ((g.az - AZ0 - drift * 1.3) % AZW + AZW) % AZW, g.el, d3);
      if (!project(cam, cam.C[0] + d3[0] * 800, cam.C[1] + d3[1] * 800, cam.C[2] + d3[2] * 800, p)) continue;
      if (p[0] < -80 || p[0] > W + 80 || p[1] < -80 || p[1] > H + 80) continue;
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(g.rot + t * 0.01); ctx.globalAlpha = 0.5 * dim; ctx.drawImage(gal, -g.size / 2, -g.size / 2, g.size, g.size); ctx.restore();
    }
    for (const g of bigs) {
      dir(g.az - drift * 1.3, g.el, d3);
      if (!project(cam, cam.C[0] + d3[0] * 800, cam.C[1] + d3[1] * 800, cam.C[2] + d3[2] * 800, p)) continue;
      const r = g.size * cam.f / 2;
      if (p[0] < -r || p[0] > W + r || p[1] < -r || p[1] > H + r) continue;
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(-0.35); ctx.scale(1, g.tilt); ctx.rotate(g.rot + t * 0.006); ctx.globalAlpha = g.a * dim; ctx.drawImage(galBig, -r, -r, r * 2, r * 2); ctx.restore();
    }
    // 远星
    const sd = D * 0.0004;
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = SC[c];
      for (let i = 0; i < SN; i++) {
        const s = stars[i]; if (s.c !== c) continue;
        dir(s.az - sd, s.el, d3);
        const dd = d3[0] * cam.F[0] + d3[1] * cam.F[1] + d3[2] * cam.F[2]; if (dd < 0.5) continue;
        const x = cam.cx + cam.f * (d3[0] * cam.R[0] + d3[1] * cam.R[1] + d3[2] * cam.R[2]) / dd, y = cam.cy - cam.f * (d3[0] * cam.U[0] + d3[1] * cam.U[1] + d3[2] * cam.U[2]) / dd;
        if (x < -4 || x > W + 4 || y < -4 || y > H + 4) continue;
        ctx.globalAlpha = s.a * (0.72 + 0.28 * Math.sin(t * s.tw + s.ph)) * dim;
        if (s.s <= 1.5) ctx.fillRect(x, y, s.s, s.s);
        else { ctx.beginPath(); ctx.arc(x, y, s.s * 0.62, 0, 6.3); ctx.fill(); if (s.s > 2.3) { ctx.globalAlpha *= 0.35; ctx.fillRect(x - 5, y - 0.4, 10, 0.8); ctx.fillRect(x - 0.4, y - 5, 0.8, 10); } }
      }
    }
    // 星尘：每一粒是一条短线，长度跟速度走
    const L = clamp(Math.abs(V) * 0.085, 0.05, 14) * Math.sign(V || 1);
    ctx.lineCap = 'round';
    for (let i = 0; i < DN; i++) {
      const d = dust[i], wx = wrap(d.x - D - cam.C[0]), wy = wrap(d.y - cam.C[1]), wz = wrap(d.z - cam.C[2]);
      const x = cam.C[0] + wx, y = cam.C[1] + wy, z = cam.C[2] + wz, far = Math.max(Math.abs(wx), Math.abs(wy), Math.abs(wz));
      if (!project(cam, x, y, z, p) || p[2] < 3 || !project(cam, x + L, y, z, q)) continue;
      if ((p[0] < -40 && q[0] < -40) || (p[0] > W + 40 && q[0] > W + 40) || p[1] < -20 || p[1] > H + 20) continue;
      const a = d.a * clamp(20 / p[2], 0.3, 0.95) * smooth((BOX / 2 - far) / 16) * 0.6 * dim;
      const g = ctx.createLinearGradient(p[0], p[1], q[0], q[1]); g.addColorStop(0, `rgba(225,235,255,${a})`); g.addColorStop(1, 'rgba(225,235,255,0)');
      ctx.strokeStyle = g; ctx.globalAlpha = 1; ctx.lineWidth = clamp(26 / p[2], 0.8, 2.2);
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0] + (q[0] === p[0] ? 0.8 : 0), q[1]); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.drawImage(vig, 0, 0, W, H);
  }
  return { draw };
}
