// 封面和窗口外的星空，横版竖版共用。标题先在画面中间，窗口展开时移到窗口上方，题记移到窗口下方。
import { clamp, hash, mix, prog, smooth } from './clock.js';

const palette = ['#ffd299', '#ffad52', '#86dfff', '#8398ff', '#fff2d8'];
// 两种版式的构图。glows 光团 [x, y, 半径, 颜色, 强度, 压扁]；ribbons 光束 [起点, 控制点, 终点, 颜色, 种子, 宽度]；
// horizon 地平线的弧；motto 题记的 y（封面时、窗口打开后）、字号、刻度的位置和间隔
const ART = {
  portrait: ext => ({
    glows: [[105,1190,740,'#183388',0.52],[925,470,600,'#4f2a80',0.4],[630,1390,690,'#1847c7',0.65,0.46]],
    ribbons: [[[-160,1090],[180,445],[777,462],'#549bff',38,131],[[39,727],[362,480],[936,280],'#ffb652',81,78],
      [[-200,1670],ext ? [820,1640] : [648,1650],ext ? [1140,885] : [1090,857],'#4e99ff',72,125],
      [[-90,1500],[665,1518],ext ? [945,1250] : [905,1188],'#ffb43b',91,115]],
    horizon: { glow:[282,1450,700,0.74,0.23], x:540, y:3390, r:1940, tilt:-0.1, half:980, star:[295,1466] },
    motto: { y:[1180,1600], font:[51,42], tick:77, gap:54, span:345, shade:[1460,300] } }),
  landscape: () => ({
    glows: [[250,760,760,'#183388',0.5],[1620,250,640,'#4f2a80',0.42],[1010,930,900,'#1847c7',0.6,0.4]],
    ribbons: [[[-180,640],[420,150],[1290,172],'#549bff',38,120],[[60,430],[820,200],[1715,92],'#ffb652',81,78],
      [[-200,1010],[1330,1010],[1905,430],'#4e99ff',72,125],[[-90,900],[1180,965],[1660,742],'#ffb43b',91,105]],
    horizon: { glow:[520,965,900,0.7,0.2], x:960, y:3790, r:2830, tilt:-0.035, half:1150, star:[560,976] },
    motto: { y:[806,978], font:[44,31], tick:47, gap:58, span:372, shade:[925,155] } }),
};
function light(ctx, x, y, r, tint, strength, aspect = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(1, aspect); ctx.globalAlpha *= strength;
  const g = ctx.createRadialGradient(0,0,0,0,0,r);
  g.addColorStop(0, tint); g.addColorStop(0.22, tint + '87'); g.addColorStop(1, tint + '00');
  ctx.fillStyle = g; ctx.fillRect(-r,-r,2*r,2*r); ctx.restore();
}
function star(ctx, x, y, size, color) {
  light(ctx, x,y,size * 12, color, 0.4);
  light(ctx, x,y,size * 28, color, 0.61, 0.018);
  light(ctx, x,y,size * 14, '#ffffff', 0.76, 0.038);
  ctx.save(); ctx.translate(x,y); ctx.rotate(Math.PI/2); light(ctx, 0,0,size*9,'#ffffff',0.91,0.06);
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0,0,size * 0.66,0,7); ctx.fill(); ctx.restore();
}
function skyArt(W, H, A) {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.globalCompositeOperation = 'lighter';
  for (const g of A.glows) light(c, ...g);
  for (let j = 0; j < 1450; j++) {
    const x = hash(13.5*j)*W, y = hash(9.72*j + 3)*H, s = hash(j*4.3+7);
    c.globalAlpha = 0.16 + s * 0.78; c.fillStyle = palette[j%5];
    c.fillRect(x,y,0.6 + s*s*1.7,0.6 + s*s*1.7);
    if (s > 0.986) star(c,x,y,1 + 1.3 * hash(j),palette[j%5]);
  }
  // 同一束光分成尺度不同的细丝，粒子在转弯处弥散。
  function ribbon(start, control, end, col, seed, size) {
    const point = u => [0,1].map(k => start[k]*(1-u)**2 + 2*control[k]*u*(1-u) + end[k]*u*u);
    c.save(); c.lineCap = 'round';
    for (let j = 0; j < 55; j++) {
      const d = (hash(j + seed) - 0.5) * size;
      const gr = c.createLinearGradient(...start, ...end);
      gr.addColorStop(0,col+'00'); gr.addColorStop(0.65,col+'82'); gr.addColorStop(1,j%4 ? col : '#ffffff');
      c.globalAlpha = j < 4 ? 0.1 : 0.18 + hash(j*13) * 0.35; c.strokeStyle = gr;
      c.lineWidth = j < 4 ? 5 + j * 6 : 0.4 + hash(j*11) * 1.4;
      c.beginPath(); c.moveTo(start[0]+d*2,start[1]+d);
      c.quadraticCurveTo(control[0]+d*0.38,control[1]+d*0.75,...end); c.stroke();
    }
    for (let j = 0; j < 6900; j++) {
      const b = j * 6.87 + seed, u = hash(b), [x,y] = point(u);
      const spread = (0.08 + Math.pow(hash(b+4), 3)) * size * (1.6-u) * 1.45;
      const dx = (hash(b+1)-0.5)*spread, dy = (hash(b+2)-0.5)*spread;
      const s = 0.65 + 2.8 * Math.pow(hash(b+3), 6);
      c.globalAlpha = (0.25 + 0.75 * u) * hash(b+8);
      c.fillStyle = j%5 ? col : '#fff6e8'; c.fillRect(x+dx,y+dy,s,s);
      if (s > 3.3) light(c,x+dx,y+dy,8,col,0.65);
    }
    c.globalAlpha = 1; star(c,...end,8,col); c.restore();
  }
  for (const b of A.ribbons) ribbon(...b);
  // 地平线
  c.globalAlpha = 1;
  const z = A.horizon, r = z.r;
  light(c, z.glow[0], z.glow[1], z.glow[2], '#4c87ec', z.glow[3], z.glow[4]);
  c.globalCompositeOperation = 'source-over';
  c.save(); c.translate(z.x, z.y); c.rotate(z.tilt);
  const g = c.createRadialGradient(0,0,r-490,0,0,r+32);
  for (const [p,v] of [[0,'#030614'],[0.66,'#050c22'],[0.88,'#0d2452'],[0.925,'#457ccf'],[0.937,'#e0f9ff'],[0.943,'#659ef7bb'],[1,'#3678fd00']]) g.addColorStop(p,v);
  c.fillStyle = g; c.fillRect(-z.half,-r-36,z.half*2,750); c.restore();
  c.globalCompositeOperation = 'lighter'; star(c,...z.star,7,'#a0daff');
  return canvas;
}

export function makeCover({ W,H, wc, clock, title, S }) {
  const P = H > W, A = ART[P ? 'portrait' : 'landscape'](!!title[3]), M = A.motto;
  const art = skyArt(W,H,A);
  const [a,b] = wc.cover_exit.map(clock.at), [c,d] = wc.cover_hide.map(clock.at);
  const codaMotto = wc.coda_motto?.map(clock.at);
  // 横版的标题：封面时年份在上、片名在下；窗口展开后上方空间矮，并成一行
  const gauge = document.createElement('canvas').getContext('2d');
  const measure = (s,f) => { gauge.font = '700 '+f+'px "Han Demo"'; gauge.letterSpacing = '5px'; return gauge.measureText(s).width; };
  function wideTitle(ctx,cover,alpha) {
    const big = 312, mid = 100, small = 66, side = 46, gap = 26;
    const wy = measure(title[0],big)*small/big, wt = measure(title[1],mid)*side/mid, x0 = -(wy+gap+wt)/2;
    ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.translate(W/2,0); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
    ctx.globalAlpha = alpha; ctx.shadowColor = '#030514'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 6;
    if (title[2]) {
      ctx.save(); ctx.translate(0,mix(38,262,cover)); const z = mix(0.52,1,cover); ctx.scale(z,z);
      ctx.fillStyle = '#c1defc'; ctx.font = '500 36px "Han Demo"'; ctx.letterSpacing = '14px'; ctx.fillText(title[2],7,0); ctx.restore();
    }
    ctx.save(); ctx.translate(mix(x0+wy/2,0,cover),mix(108,556,cover)); { const z = mix(small/big,1,cover); ctx.scale(z,z); }
    const gold = ctx.createLinearGradient(0,-230,0,30);
    for (const [p,col] of [[0,'#fff8e7'],[0.38,'#ffe4a3'],[0.65,'#ffc467'],[0.92,'#e89333'],[1,'#ffe094']]) gold.addColorStop(p,col);
    ctx.fillStyle = gold; ctx.font = '700 '+big+'px "Han Demo"'; ctx.letterSpacing = '5px'; ctx.fillText(title[0],0,0); ctx.restore();
    ctx.save(); ctx.translate(mix(x0+wy+gap+wt/2,0,cover),mix(102,706,cover)); { const z = mix(side/mid,1,cover); ctx.scale(z,z); }
    ctx.fillStyle = '#fff9ee'; ctx.font = '700 '+mid+'px "Han Demo"'; ctx.letterSpacing = '5px'; ctx.fillText(title[1],0,0); ctx.restore();
    ctx.restore();
  }
  function draw(ctx,t) {
    const cover = 1 - smooth(prog(t,a,b)), coda = t >= S.fade[0];
    const titleAlpha = 1 - smooth(prog(t,c,d));
    const mottoAlpha = coda ? (codaMotto ? smooth(prog(t,...codaMotto)) : 0)
      : wc.sync_cover_fade ? titleAlpha : 1-smooth(prog(t,S.dissolve-0.94,S.dissolve));
    const blend = coda ? smooth(prog(t,S.fade[0],S.fade[1]+0.6)) : 1 - smooth(prog(t,S.dissolve-0.8,S.bloom-0.35));
    if (!blend) return;
    ctx.save();
    const k = coda ? smooth(prog(t,S.glitch,S.lock+0.4)) : 0;
    ctx.globalAlpha = blend * (0.37 + 0.58 * cover);
    ctx.fillStyle = '#020619'; ctx.fillRect(0,0,W,H);
    const gathering = coda ? 1 - smooth(prog(t,S.scroll[0],S.scroll[1])) : 0;
    ctx.save(); ctx.globalAlpha = blend * (cover + (1-cover) * (0.45 + 0.22*k)) * (1 - gathering * 0.88);
    ctx.translate(W/2,H/2+(title[3] && !coda ? (1-cover)*(P ? 95 : 40) : 0));
    const scale = 1 + (1-cover) * (0.35 + 0.03*Math.sin(t*0.65));
    ctx.scale(scale,scale); ctx.drawImage(art,-W/2,-H/2); ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    for (let j = 0; j < 27; j++) {
      const v = (hash(j*7.88) + Math.max(0,t-0.07) * (0.036 + 0.09*hash(j*8.4))) % 1;
      const x = -40 + (W+150)*v, y = hash(5.2*j+4) * (H+610) - 580 * v;
      const col = palette[j%5], len = 150+270*hash(j+4);
      ctx.globalAlpha = blend * (0.2+hash(j+5)*0.8) * Math.sin(Math.PI*v) * (1-gathering);
      const g = ctx.createLinearGradient(x,y,x-len,y+len*0.47);
      g.addColorStop(0,col); g.addColorStop(1,col+'00'); ctx.strokeStyle = g;
      ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x-len,y+len*0.47); ctx.stroke();
      star(ctx,x,y,1 + hash(j+1)*2.2,col);
    }
    if (title[3] && (!coda || mottoAlpha>0)) {
      ctx.save(); ctx.globalCompositeOperation='source-over';
      ctx.globalAlpha=0.65*(1-cover)*(coda ? mottoAlpha : 1);
      const shade=ctx.createLinearGradient(0,M.shade[0],0,M.shade[0]+M.shade[1]);
      shade.addColorStop(0,'#03071900'); shade.addColorStop(0.48,'#030719'); shade.addColorStop(1,'#03071900');
      ctx.fillStyle=shade; ctx.fillRect(0,M.shade[0],W,M.shade[1]); ctx.restore();
    }
    if (!coda && t < d && !P) wideTitle(ctx,cover,titleAlpha);
    if (!coda && t < d && P) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.translate(W/2, mix(245,title[2] ? 912 : 864,cover));
      const z = mix(0.46,1,cover); ctx.scale(z,z); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = titleAlpha;
      ctx.shadowColor = '#030514'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
      if (title[2]) {
        ctx.fillStyle = '#c1defc'; ctx.font = '500 38px "Han Demo"'; ctx.letterSpacing = '13px';
        ctx.fillText(title[2],6,-316,W-190);
      }
      ctx.font = '700 348px "Han Demo"'; ctx.letterSpacing = '5px';
      const gold = ctx.createLinearGradient(0,-255,0,35);
      for (const [p,col] of [[0,'#fff8e7'],[0.38,'#ffe4a3'],[0.65,'#ffc467'],[0.92,'#e89333'],[1,'#ffe094']]) gold.addColorStop(p,col);
      ctx.fillStyle = gold; ctx.fillText(title[0],0,0,W-116);
      ctx.font = '700 112px "Han Demo"'; ctx.letterSpacing = '6px'; ctx.fillStyle = '#fff9ee';
      ctx.fillText(title[1],0,165,W-112);
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      if (!title[3]) {
        const rule = ctx.createLinearGradient(-384,0,384,0);
        rule.addColorStop(0,'#ffca6400'); rule.addColorStop(0.5,'#ffda88'); rule.addColorStop(1,'#ffca6400');
        ctx.fillStyle = rule; ctx.fillRect(-384,245,768,2);
        ctx.globalCompositeOperation = 'lighter'; star(ctx,0,246,5,'#ffc879');
      }
      ctx.restore();
    }
    if (title[3] && mottoAlpha>0) {
      // 片头星光依次经过十二个刻度，尾声题记重现时停在最后一个刻度。
      const opened = 1-cover, y = mix(...M.y,opened);
      const alpha=mottoAlpha;
      ctx.save(); ctx.globalCompositeOperation='source-over'; ctx.translate(W/2,y);
      ctx.globalAlpha=alpha; ctx.fillStyle='#d0e6ff'; ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.shadowColor='#020617'; ctx.shadowBlur=14; ctx.shadowOffsetY=3;
      ctx.font='500 '+mix(...M.font,opened)+'px "Han Demo"'; ctx.letterSpacing='8px';
      ctx.fillText(title[3],4,0,W-220);
      ctx.shadowBlur=0; ctx.shadowOffsetY=0;
      const span=M.span, track=ctx.createLinearGradient(-span,0,span,0);
      track.addColorStop(0,'#a9c8ff00'); track.addColorStop(0.5,'#c5e2ff'); track.addColorStop(1,'#a9c8ff00');
      ctx.fillStyle=track; ctx.globalAlpha=alpha*opened*0.54; ctx.fillRect(-span,M.tick-1,span*2,1.5);
      const year=prog(t,b,S.dissolve);
      for(let i=0;i<12;i++){
        const x=(i-5.5)*M.gap, lit=smooth(prog(year*11-i,-0.5,0.3));
        ctx.globalAlpha=alpha*opened*(0.38+0.58*lit);
        ctx.fillStyle=lit>0.5?'#ffce80':'#bfdeff';
        ctx.beginPath(); ctx.arc(x,M.tick,i%3===0?4.5:3,0,7); ctx.fill();
      }
      ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=alpha*opened;
      star(ctx,mix(-5.5*M.gap,5.5*M.gap,year),M.tick,4.8,'#ffca79'); ctx.restore();
    }
    ctx.restore();
  }
  return { draw, open: t => smooth(prog(t,mix(a,b,0.32),b)) };
}
