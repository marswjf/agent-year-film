// 终端窗口的外壳（标题栏、标签页、窗口按钮、阴影）和两段转场。
//   开场：字先亮起来，一行一行压成光丝向前飞走；窗框向外扩出画面，窗里露出星空，镜头跟着钻进去。
//   尾声：倒过来，光丝从后面飞回来落成一行行字，窗框从画面外收回来。
// 终端的内容先画在一张离屏画布上（底是透明的），窗口的底色由这里另画，转场时可以单独淡掉。
import { smooth, prog, mix, clamp, hash } from './clock.js';
import { CH, OY, OX, CW, COLS, ROWS } from './term.js';
import { makeCover } from './cover.js';

const TB = 46; // 标题栏高度（窗口不缩放时的像素）

export function makeWindow({ script, text, term, W, H, seeds, clock, entryAngle }) {
  const Wc = OX * 2 + COLS * CW, Hc = OY * 2 + ROWS * CH; // 窗口内容的大小（由终端的列数行数定）；W、H 是画面的大小
  const mk = () => { const c = document.createElement('canvas'); c.width = Wc; c.height = Hc; return c; };
  const off = mk(), eff = mk(), octx = off.getContext('2d'), ectx = eff.getContext('2d');
  const wc = (H > W && script.window_v) || script.window,
    S = term.S, tx = text.terminal.window;
  const [fx, fy] = wc.focus;
  const coverText = text.terminal.cover || text.terminal.cover_v;
  const cover = wc.cover_exit && coverText ? makeCover({W,H,wc,clock,title:coverText,S}) : null;
  const flight = seeds?.length && wc.collect ? {
    start: clock.at(wc.collect[0]), end: clock.at(wc.collect[1]),
    seeds: seeds.map(s => ({ ...s, x: (s.x-W/2)/wc.scale[1]+Wc/2, y: (s.y-H/2)/wc.scale[1]+(Hc-TB)/2, vx: s.vx/wc.scale[1], vy: s.vy/wc.scale[1] }))
  } : null;

  function chrome(ctx, x, y, w, k, title) {
    const tb = TB * k, top = y - tb;
    ctx.fillStyle = '#1a1b20'; ctx.fillRect(x, top, w, tb + 1);
    // 当前标签页：和终端同色，上面两个圆角
    const tw = 318 * k, tl = x + 10 * k, tt = top + 8 * k;
    ctx.fillStyle = 'rgb(12,12,12)'; ctx.beginPath(); ctx.roundRect(tl, tt, tw, tb - 8 * k + 1, [8 * k, 8 * k, 0, 0]); ctx.fill();
    if (title === tx.title_app && tx.icon_app === 'spark') { // 应用自己的图标：一圈放射的短线
      const ix = tl + 24 * k, iy = tt + 19.5 * k;
      ctx.strokeStyle = '#d97757'; ctx.lineCap = 'round'; ctx.lineWidth = 2.5 * k;
      for (let i = 0; i < 12; i++) { const an = (i / 12) * Math.PI * 2 + 0.16, r1 = 1.6 * k, r2 = (i % 2 ? 7.4 : 9.6) * k; ctx.beginPath(); ctx.moveTo(ix + Math.cos(an) * r1, iy + Math.sin(an) * r1); ctx.lineTo(ix + Math.cos(an) * r2, iy + Math.sin(an) * r2); ctx.stroke(); }
    } else {
      ctx.fillStyle = '#2b5fc4'; ctx.beginPath(); ctx.roundRect(tl + 14 * k, tt + 9 * k, 20 * k, 20 * k, 4 * k); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.font = `700 ${11 * k}px "Mono Demo"`; ctx.fillText(tx.icon, tl + 24 * k, tt + 19.5 * k);
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillStyle = '#e4e4e4'; ctx.font = `400 ${15.5 * k}px "Han Demo"`; ctx.fillText(title, tl + 44 * k, tt + 20 * k);
    // 标签页的关闭、新建、下拉
    ctx.strokeStyle = '#a9abae'; ctx.lineWidth = Math.max(1, 1.2 * k); ctx.lineCap = 'round';
    const cross = (cx, cy, r) => { ctx.beginPath(); ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r); ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r); ctx.stroke(); };
    const my = tt + 19.5 * k;
    cross(tl + tw - 20 * k, my, 4.2 * k);
    let px = tl + tw + 22 * k; ctx.beginPath(); ctx.moveTo(px - 5.5 * k, my); ctx.lineTo(px + 5.5 * k, my); ctx.moveTo(px, my - 5.5 * k); ctx.lineTo(px, my + 5.5 * k); ctx.stroke();
    px += 34 * k; ctx.beginPath(); ctx.moveTo(px - 4.5 * k, my - 2 * k); ctx.lineTo(px, my + 2.5 * k); ctx.lineTo(px + 4.5 * k, my - 2 * k); ctx.stroke();
    // 窗口按钮
    const by = top + tb / 2; let bx = x + w - 30 * k;
    cross(bx, by, 5 * k); bx -= 46 * k;
    ctx.strokeRect(bx - 5 * k, by - 5 * k, 10 * k, 10 * k); bx -= 46 * k;
    ctx.beginPath(); ctx.moveTo(bx - 5.5 * k, by); ctx.lineTo(bx + 5.5 * k, by); ctx.stroke();
  }

  // 一行一行压成光丝。u 是转场进度（0 完整的字，1 全部飞走）；dir = 1 向右飞走，-1 从左边飞来
  const probe = document.createElement('canvas'); probe.width = 240; probe.height = 64;
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  const TINTS = ['#FFC857', '#6FA8FF', '#5FE3B5', '#B79CFF', '#8FE3FF', '#FF9E6B'];
  function streaks(u, z, dir) {
    ectx.setTransform(1, 0, 0, 1, 0, 0); ectx.clearRect(0, 0, Wc, Hc);
    const bh = CH * z, n = Math.min(64, Math.ceil(Hc / bh) + 1);
    // 每一行字到哪里为止：缩成一行一像素再读回来
    pctx.clearRect(0, 0, 240, 64);
    for (let r = 0; r < n; r++) pctx.drawImage(off, 0, OY * z + r * bh - bh, Wc, bh, 0, r, 240, 1);
    const px = pctx.getImageData(0, 0, 240, n).data;
    for (let r = 0; r < n; r++) {
      const y = OY * z + r * bh - bh, d = 0.34 * hash(r * 7.13 + 2), p = clamp((u - d) / 0.66);
      const lit = smooth(prog(p, 0, 0.28)), cq = smooth(prog(p, 0.16, 0.62)), fq = Math.pow(prog(p, 0.34, 1), 2.6);
      const sy = mix(1, 0.045, cq), sx = 1 + cq * 0.5 + fq * 3.2, a = 1 - smooth(prog(p, 0.86, 1));
      if (a <= 0.01) continue;
      const dx = dir > 0 ? fq * Wc * 1.7 : -fq * Wc * 1.7 - Wc * (sx - 1), dy = y + (bh * (1 - sy)) / 2;
      ectx.globalCompositeOperation = 'source-over'; ectx.globalAlpha = a;
      ectx.drawImage(off, 0, y, Wc, bh, dx, dy, Wc * sx, bh * sy);
      let ext = 0; for (let c = 239; c >= 0; c--) if (px[(r * 240 + c) * 4 + 3] > 24) { ext = ((c + 1) / 240) * Wc; break; }
      if (lit > 0.01) { // 压扁以后要更亮，才像一条光
        ectx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 1 + Math.round(cq * 3); i++) { ectx.globalAlpha = a * lit * 0.7; ectx.drawImage(off, 0, y, Wc, bh, dx, dy - i * 0.5, Wc * sx, bh * sy + i); }
        if (ext > 0 && cq > 0.3) { // 行尾亮起一个头，整行成了一颗小彗星
          const hx = dx + ext * sx, hy = y + bh / 2, col = TINTS[r % TINTS.length], k2 = smooth(prog(cq, 0.3, 1)), len = Math.min(ext * sx, 520 + fq * 900);
          const g = ectx.createLinearGradient(hx, 0, hx - len, 0); g.addColorStop(0, '#ffffff'); g.addColorStop(0.12, col); g.addColorStop(1, 'rgba(0,0,0,0)');
          ectx.globalAlpha = a * k2 * 0.9; ectx.fillStyle = g; ectx.fillRect(hx - len, hy - 1.6, len, 3.2);
          const rg = ectx.createRadialGradient(hx, hy, 0, hx, hy, bh * 0.9); rg.addColorStop(0, '#ffffff'); rg.addColorStop(0.2, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
          ectx.fillStyle = rg; ectx.fillRect(hx - bh, hy - bh, bh * 2, bh * 2);
          ectx.globalAlpha = a * k2 * 0.7; ectx.fillStyle = '#fff'; ectx.fillRect(hx - bh * 1.5, hy - 0.7, bh * 3, 1.4); ectx.fillRect(hx - 0.7, hy - bh * 1.5, 1.4, bh * 3);
        }
      }
    }
    ectx.globalCompositeOperation = 'source-over'; ectx.globalAlpha = 1;
    return eff;
  }

  // 画面干扰：内容分成红、青两份左右错开，再横着切成若干条，其中几条整条错位或丢掉。amt 是强度，每一帧的花样由帧号决定
  let tmpR = null, tmpC = null;
  const split = (c, color) => { const g = c.getContext('2d'); g.globalCompositeOperation = 'copy'; g.drawImage(off, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, Wc, Hc); g.globalCompositeOperation = 'destination-in'; g.drawImage(off, 0, 0); };
  function glitch(amt, t) {
    if (!tmpR) { tmpR = mk(); tmpC = mk(); }
    split(tmpR, '#ff0000'); split(tmpC, '#00ffff');
    ectx.setTransform(1, 0, 0, 1, 0, 0); ectx.globalCompositeOperation = 'source-over'; ectx.globalAlpha = 1; ectx.clearRect(0, 0, Wc, Hc);
    ectx.globalCompositeOperation = 'lighter';
    const f = Math.floor(t * 30 + 0.5), sp = amt * 10;
    for (let y = 0, i = 0; y < Hc; i++) {
      const h = 12 + Math.floor(hash(f * 1.37 + i * 5.1) * 96), r = hash(f * 2.11 + i * 9.7);
      const dx = r < 0.16 + amt * 0.3 ? (hash(f * 3.3 + i * 1.9) - 0.5) * amt * 170 : 0;
      if (r < 1 - amt * 0.09) { ectx.drawImage(tmpR, 0, y, Wc, h, dx - sp, y, Wc, h); ectx.drawImage(tmpC, 0, y, Wc, h, dx + sp, y, Wc, h); }
      y += h;
    }
    ectx.globalCompositeOperation = 'source-over';
    return eff;
  }

  // k 缩放；(cx, cy) 内容区中心；body 窗口底色还剩多少；img 要贴的内容
  function frame(ctx, k, cx, cy, alpha, body, title, img) {
    const w = Wc * k, h = Hc * k, tb = TB * k, x = cx - w / 2, y = cy - h / 2, r = 11 * k;
    ctx.save();
    if (alpha * body > 0.003) {
      ctx.globalAlpha = alpha * body;
      ctx.shadowColor = 'rgba(0,0,0,0.72)'; ctx.shadowBlur = Math.min(90 * k, 150); ctx.shadowOffsetY = Math.min(30 * k, 50); // 放大以后阴影不再跟着变大，太大的模糊很慢
      ctx.fillStyle = 'rgba(12,12,12,0.93)'; ctx.beginPath(); ctx.roundRect(x, y - tb, w, h + tb, r); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    }
    ctx.beginPath(); ctx.roundRect(x, y - tb, w, h + tb, r); ctx.clip();
    if (alpha > 0.003) { ctx.globalAlpha = alpha; chrome(ctx, x, y, w, k, title); }
    ctx.restore();
    ctx.save(); // 飞走的光丝不受窗框裁切
    ctx.globalAlpha = 1; ctx.drawImage(img, x, y, w, h);
    if (alpha > 0.003) { ctx.globalAlpha = alpha; ctx.strokeStyle = 'rgba(190,205,255,0.22)'; ctx.lineWidth = Math.max(1, 1.2 * k); ctx.beginPath(); ctx.roundRect(x, y - tb, w, h + tb, r); ctx.stroke(); }
    ctx.restore();
  }

  function paint(t) {
    octx.setTransform(1, 0, 0, 1, 0, 0); octx.globalAlpha = 1; octx.clearRect(0, 0, Wc, Hc);
    if (t < S.bloom) term.drawOpening(octx, t, 1); else term.drawCoda(octx, t);
  }

  // 从各段字符的原位沿视线向外拉开，过渡到迎面的舰队。
  function radial(u) {
    ectx.clearRect(0,0,Wc,Hc);
    ectx.globalCompositeOperation = 'source-over';
    pctx.clearRect(0,0,20,ROWS);
    pctx.drawImage(off,OX,OY,60*CW,ROWS*CH,0,0,20,ROWS);
    const pixels = pctx.getImageData(0,0,20,ROWS).data;
    for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col += 3) {
      const x = OX + col * CW, y = OY + row * CH;
      const v = smooth(prog(u, 0.19 * hash(row*5.37+col), 0.93));
      const dx = x + 1.5 * CW - Wc*fx, dy = y + CH/2 - Hc*fy;
      const ox = x + 1.5 * CW + dx*v*v, oy = y + CH/2 + dy*v*v;
      const thin = smooth(prog(v,0.03,0.61)), len = 0.26 * v * Math.hypot(dx,dy);
      ectx.globalAlpha = 1-thin;
      ectx.drawImage(off,x,y,3*CW,CH,ox-1.5*CW,oy-CH/2,3*CW,CH);
      if (thin > 0 && v < 1 && pixels[(row * 20 + col/3) * 4 + 3] > 12) {
        ectx.save(); ectx.translate(ox,oy); ectx.rotate(Math.atan2(dy,dx));
        ectx.globalAlpha = thin * (1-smooth(prog(v,0.72,1)));
        const g = ectx.createLinearGradient(-len,0,1,0); g.addColorStop(0,'transparent'); g.addColorStop(0.8,TINTS[(row+col)%TINTS.length]); g.addColorStop(1,'white');
        ectx.fillStyle = g; ectx.fillRect(-len,-1.1,len+1,2.2); ectx.restore();
      }
    }
    ectx.globalAlpha = 1;
    return eff;
  }
  // 窗框继续向外扩，字符在屏幕坐标中沿首颗彗星的投影方向飞出，不随窗框向四周散开。
  function launch(ctx,u,k0) {
    const cols = Math.round(COLS/4), cell = COLS*CW/cols, dx = Math.cos(entryAngle), dy = Math.sin(entryAngle);
    pctx.clearRect(0,0,cols,ROWS);
    pctx.drawImage(off,OX,OY,COLS*CW,ROWS*CH,0,0,cols,ROWS);
    const mask = pctx.getImageData(0,0,cols,ROWS).data;
    const x0 = (W-Wc*k0)/2, y0 = (H-(Hc-TB)*k0)/2;
    ctx.save(); ctx.globalAlpha = 1-smooth(prog(u,0.08,0.39));
    ctx.drawImage(off,x0,y0,Wc*k0,Hc*k0);
    ctx.globalCompositeOperation='lighter';
    for (let r=0;r<ROWS;r++) for (let col=0;col<cols;col++) {
      const j = r*cols+col;
      if (mask[j*4+3] < 10) continue;
      const seed = hash(j*8.1+1);
      const p = prog(u,0.08+0.19*seed,1);
      if (!p) continue;
      const run = (1490+680*hash(j*3.13))*p*p;
      const x = x0+(OX+(col+0.5)*cell)*k0+dx*run;
      const y = y0+(OY+(r+0.5)*CH)*k0+dy*run;
      const len = 6+(100+240*seed)*smooth(prog(p,0,0.68));
      ctx.save(); ctx.translate(x,y); ctx.rotate(entryAngle);
      ctx.globalAlpha = smooth(prog(p,0,0.23))*(1-smooth(prog(p,0.65,1)));
      const g=ctx.createLinearGradient(-len,0,0,0);
      g.addColorStop(0,'transparent'); g.addColorStop(0.76,TINTS[j%TINTS.length]); g.addColorStop(1,'#fff');
      ctx.fillStyle=g; ctx.fillRect(-len,-1.1,len,2.2);
      ctx.globalAlpha *= 0.19; ctx.fillRect(-len,-3.5,len,7);
      ctx.restore();
    }
    ctx.restore();
  }
  function place(ctx, t, k0, u, dir, title, z) {
    const ds = wc.dive_scale, k = k0 * Math.pow(ds, Math.pow(u, 2.4));
    const c0 = [W / 2, H / 2 + (TB * k0) / 2], f0 = [c0[0] + (fx - 0.5) * Wc * k0, c0[1] + (fy - 0.5) * Hc * k0];
    const fp = [mix(f0[0], W / 2, smooth(u)), mix(f0[1], H / 2, smooth(u))];
    paint(t);
    const ga = u > 0 || !term.glitchAt ? 0 : term.glitchAt(t);
    const fcx = fp[0] - (fx - 0.5) * Wc * k, fcy = fp[1] - (fy - 0.5) * Hc * k;
    if (wc.fleet_entry && dir > 0 && u > 0) {
      ectx.clearRect(0,0,Wc,Hc);
      frame(ctx,k,fcx,fcy,1-smooth(prog(u,0.4,0.74)),1-smooth(prog(u,0.1,0.55)),title,eff);
      launch(ctx,u,k0);
      return;
    }
    const img = u > 0 ? (wc.radial && COLS === 60 ? radial(u) : streaks(u, z, dir)) : ga > 0 ? glitch(ga, t) : off;
    frame(ctx, k, fcx, fcy, 1 - smooth(prog(u, 0.55, 0.92)), 1 - smooth(prog(u, 0.12, 0.6)), title, img);
    if (!flight && term.drawDots && t >= S.bloom) { ctx.save(); ctx.translate(fcx - (Wc * k) / 2, fcy - (Hc * k) / 2); ctx.scale(k, k); term.drawDots(ctx, t); ctx.restore(); }
  }

  function draw(ctx, t) {
    cover?.draw(ctx,t);
    if (t < S.bloom) {
      const v = cover ? cover.open(t) : 1;
      if (v <= 0) return;
      ctx.save(); ctx.translate(W/2,H/2); ctx.scale(v,v); ctx.translate(-W/2,-H/2);
      place(ctx, t, mix(wc.scale[0], wc.scale[1], smooth(prog(t, 0, S.dissolve))) * term.zoomAt(t), prog(t, S.dissolve, S.bloom), 1, t >= S.ui ? tx.title_app : tx.title_shell, 1);
      ctx.restore();
    }
    else if (t >= S.fade[0] && t < S.black) place(ctx, t, wc.scale[1] - 0.02 * smooth(prog(t, S.fade[1], S.black)) + (S.lock < S.off ? 0.06 * smooth(prog(t, S.lock, S.off)) + 0.012 * Math.pow(1 - prog(t, S.lock, S.lock + 0.3), 3) * (t >= S.lock) : 0), 1 - prog(t, S.fade[0], S.fade[1]), -1, tx.title_app, 1);
    if (flight && t >= flight.start && t <= S.scroll[1] + 0.3) {
      const k = wc.scale[1] - 0.02 * smooth(prog(t,S.fade[1],S.black));
      ctx.save(); ctx.translate((W-Wc*k)/2,(H-(Hc-TB)*k)/2); ctx.scale(k,k);
      term.drawDots(ctx,t,flight); ctx.restore();
    }
  }
  return { draw };
}
