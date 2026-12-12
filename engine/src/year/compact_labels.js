// 精简标签，横版竖版共用。先按相同时间步长预排整段，再从表里读，分段渲染和任意跳转得到相同结果。
import { clamp, smooth, mix, prog } from './clock.js';
import { project } from './story.js';

const hz = 30;
// 两种版式的版面：zones 是角落文字区，标签要避开；size 是字号的基准、下限、上限；top、bottom 是标签能放的上下边；
// fade 是彗星靠近上下边时标签淡出的范围；floor 是功能行的下边。
const LAYOUTS = {
  portrait: { zones: W => [{left:0,top:0,right:590,bottom:464},{left:590,top:0,right:W,bottom:279},{left:502,top:1344,right:W,bottom:1600}],
    size:[48,32,54], top:[292,290,280,310], bottom:[1540,1550,1530], fade:[274,393,1570], floor:1560 },
  landscape: { zones: W => [{left:0,top:0,right:590,bottom:378},{left:W-500,top:0,right:W,bottom:424}],
    size:[40,27,46], top:[34,32,28,36], bottom:[806,812,800], fade:[-30,40,845], floor:822 },
};
const fonts = ['700 100px "Han Demo"', '600 100px "Han Demo"', '700 100px "Mono Demo"'];
const spin = [...'·✢✳✶✻✽✻✶✳✢'];
const gap = (a,b) => Math.max(a.left-b.right,b.left-a.right,a.top-b.bottom,b.top-a.bottom);
const coreGap = (a,h) => Math.hypot(Math.max(a.left-h.x,h.x-a.right,0),Math.max(a.top-h.y,h.y-a.bottom,0));
const priority = (a,b) => b.intro-a.intro || a.behind-b.behind || b.alpha-a.alpha;

// 先排主角，再给后排挑选附近的空位。整段预排时优先维持同一侧，避免上下反复切换。
function reserveLabels(frames,W,L) {
  const zones = L.zones(W);
  for (let i=0;i<frames.length;i++) {
    const ordered = Object.values(frames[i]).sort(priority), placed=[];
    for (const a of ordered) {
      const {x,y,tr}=a.h, w=a.right-a.left, h=a.bottom-a.top;
      const before=frames[i-1]?.[tr.id];
      const options=[[a.left,a.top],[x+38,y-0.42*h],[x-w-30,y+29],[x+24,y-h-28],
        [x-w-26,y-h-24],[x-w-36,y-0.56*h],[x-0.5*w,y+42],[x-0.5*w,y-h-44]];
      let best=Infinity;
      options.forEach(([ox,oy],side)=>{
        if (a.holdLeft && side!==2) return;
        if (!a.holdLeft && (a.leader>0.05 || a.fixed) && side!==0) return;
        const left=clamp(ox,28,W-w-32), top=clamp(oy,L.top[0],L.bottom[0]-h);
        const box={left,top,right:left+w,bottom:top+h};
        let cost=side*20 + Math.hypot(ox-left,oy-top)*0.9;
        if (before && before.side!==side) cost+=155;
        // 提前看相邻航道里的亮芯。能持续容纳标签的位置优先，避免临近换位才横跨彗头。
        for (let j=3;j<=33;j+=6) {
          const future=frames[i+j], next=future?.[tr.id];
          if (!next) break;
          const sx=next.h.x-x, sy=next.h.y-y;
          const moved={left:left+sx,right:left+sx+w,top:top+sy,bottom:top+sy+h};
          for(const b of Object.values(future)) if (b.h.tr!==tr) cost+=b.h.visibility*2*Math.max(0,46-coreGap(moved,b.h));
        }
        for(const b of zones) cost+=5*Math.max(0,20-gap(box,b));
        for(const b of placed) cost+=6*Math.max(0,19-gap(box,b));
        for(const b of ordered) cost+=b.h.visibility*5*Math.max(0,34-coreGap(box,b.h));
        if(cost<best) { best=cost; a.side=side; a.ox=left-x; a.oy=top-y; }
      });
      a.w=w; a.hgt=h;
      if(a.alpha>0.08) placed.push({left:x+a.ox,top:y+a.oy,right:x+a.ox+w,bottom:y+a.oy+h});
    }
  }
  for (let i=0;i<frames.length;i++) {
    const ordered = Object.values(frames[i]).sort(priority), placed=[];
    for(const a of ordered) {
      let sx=0,sy=0,sum=0;
      for(let j=-14;j<=14;j++){
        const b=frames[i+j]?.[a.h.tr.id], k=15-Math.abs(j);
        if(b){ sx+=k*b.ox; sy+=k*b.oy; sum+=k; }
      }
      a.left=clamp(a.h.x+sx/sum,28,W-a.w-32); a.top=clamp(a.h.y+sy/sum,L.top[1],L.bottom[0]-a.hgt);
      a.right=a.left+a.w; a.bottom=a.top+a.hgt;
      // 相邻文字块接近时先让出必要宽度，仍然放不下再降低亮度。
      const obstacles=zones.concat(placed.filter(b=>b.alpha>0.15));
      let best=Infinity, chosen=a;
      const move=(left,top)=>{
        if (left<27 || left+a.w>W-27 || top<L.top[2] || top+a.hgt>L.bottom[1]) return;
        const box={left,top,right:left+a.w,bottom:top+a.hgt};
        let cost=Math.hypot(left-a.left,top-a.top);
        cost+=Math.max(0,coreGap(box,a.h)-92)*3;
        for (const b of obstacles) cost+=Math.max(0,10-gap(box,b))*4;
        for (const b of ordered) cost+=Math.max(0,25-coreGap(box,b.h))*b.h.visibility*2;
        if(cost<best) {best=cost;chosen=box;}
      };
      move(a.left,a.top);
      if (best>1 && a.behind>0.08) for(const b of obstacles){
        if(gap(a,b)>20) continue;
        move(b.left-a.w-14,a.top); move(b.right+14,a.top);
        move(a.left,b.top-a.hgt-14); move(a.left,b.bottom+14);
      }
      Object.assign(a,chosen);
      a.bx=a.left-a.h.x; a.by=a.top-a.h.y;
      placed.push(a);
    }
  }
  for (let i=0;i<frames.length;i++) {
    const ordered = Object.values(frames[i]).sort(priority), placed=[];
    for(const a of ordered){
      let sx=0,sy=0,sum=0;
      for(let k=-6;k<=6;k++){
        const b=frames[i+k]?.[a.h.tr.id], w=7-Math.abs(k);
        if(b){sx+=w*b.bx; sy+=w*b.by; sum+=w;}
      }
      a.left=clamp(a.h.x+sx/sum,28,W-a.w-32);
      a.top=clamp(a.h.y+sy/sum,L.top[1],L.bottom[0]-a.hgt);
      a.right=a.left+a.w; a.bottom=a.top+a.hgt;
      a.base=a.alpha;
      const own=coreGap(a,a.h);
      a.alpha*=smooth(prog(210-own,0,105));
      for (const z of zones) a.alpha*=smooth(prog(gap(a,z),-10,8));
      for (const b of placed) if (b.alpha>0.12) a.alpha*=smooth(prog(gap(a,b),-2,10));
      for (const b of ordered) {
        const d=coreGap(a,b.h);
        if (d<24) a.alpha*=1-(a.leader>0.01?0.16:0.48)*b.h.visibility*(1-smooth(prog(d,0,24)));
      }
      placed.push(a);
    }
  }
  // 项目名和附属行分别计算。功能区被挤占时，如果名称仍有空间，就继续显示名称。
  for (const layout of frames) {
    const occupied=zones.concat(Object.values(layout).filter(a=>a.alpha>0.12));
    for(const a of Object.values(layout).sort(priority)) {
      const title={left:a.left, top:a.top+0.6*a.size, right:a.left+a.h.title*a.size, bottom:a.top+1.78*a.size};
      const room=occupied.every(b=>b===a || gap(title,b)>3);
      a.nameAlpha=room ? Math.max(a.alpha,Math.min(0.52,a.base)) : a.alpha;
      if (a.alpha<=0.12 && a.nameAlpha>0.12) occupied.push(title);
    }
  }
  // 密集交汇时，把名称单独放到相邻的空隙里。按前后两侧的空间预留平移时间。
  const band = a => ({left:a.left, top:a.top+0.59*a.size, right:a.left+a.h.title*a.size, bottom:a.top+1.76*a.size});
  for (let i=0;i<frames.length;i++) {
    const all=Object.values(frames[i]).sort(priority);
    const busy=zones.concat(all.filter(a=>a.alpha>0.1));
    for(const a of all) if(a.alpha<=0.1 && a.nameAlpha>0.1) busy.push(band(a));
    for(const a of all) {
      a.shift=0;
      if(a.nameAlpha>0.1 || a.base<0.1) continue;
      const name=band(a), candidates=[0];
      for(const b of busy) if(b.right>name.left && b.left<name.right) candidates.push(b.top-9-name.bottom,b.bottom+9-name.top);
      const previous=frames[i-1]?.[a.h.tr.id]?.shift||0;
      let best=Infinity;
      for(const shift of candidates) {
        if(Math.abs(shift)>165) continue;
        const box={...name,top:name.top+shift,bottom:name.bottom+shift};
        if(box.top<L.top[3] || box.bottom>L.bottom[2] || busy.some(b=>gap(box,b)<4) || all.some(b=>coreGap(box,b.h)<22)) continue;
        const score=Math.abs(shift)+Math.abs(shift-previous)*0.75+Math.max(0,coreGap(box,a.h)-85)*2;
        if(score<best) {best=score; a.shift=shift;}
      }
      if(best<Infinity) busy.push({...name,top:name.top+a.shift,bottom:name.bottom+a.shift});
    }
  }
  for(let i=0;i<frames.length;i++) {
    const all=Object.values(frames[i]).sort(priority), busy=zones.concat(all.filter(a=>a.alpha>0.1));
    for(const a of all) if (a.alpha<=0.1 && a.nameAlpha>0.1) busy.push(band(a));
    for(const a of all) {
      if(a.nameAlpha>0.1 || a.base<0.1) continue;
      let sum=0;
      for(let k=-5;k<=5;k++) sum+=(6-Math.abs(k))*(frames[i+k]?.[a.h.tr.id]?.shift||0);
      const name=band(a), shift=sum/36;
      const box={...name,top:name.top+shift,bottom:name.bottom+shift};
      if(box.top<L.top[3] || box.bottom>L.bottom[2] || busy.some(b=>gap(box,b)<2) || all.some(b=>coreGap(box,b.h)<15)) continue;
      a.nameAlpha=Math.min(0.38,a.base);
      a.nameY=shift; busy.push(box);
    }
  }
}
export function makeCompactLabels(story, text, W, H) {
  const L = LAYOUTS[H > W ? 'portrait' : 'landscape'];
  const { T, tracks, nodes, bar } = story;
  const keep=story.layout.keep_labels;
  const probe = document.createElement('canvas').getContext('2d');
  const width = (s, style = 0) => { probe.font = fonts[style]; return probe.measureText(s).width / 100; };
  const verbs = Array.isArray(text.hud.lead) ? text.hud.lead : [];
  const verbWidth = Math.max(0, ...verbs.map(v => width(v, 2) * 0.51 + 0.9));
  const items = tracks.map(tr => {
    const lines = nodes.filter(n => n.id === tr.id && n.type === 'feature' && !n.card)
      .map(n => ({ ...n, badge: n.tag ? 0.51 * width(n.tag) + 0.38 : 0 }));
    const span = Math.max(width(tr.name), 0.54*width(tr.sub||'',1)+0.1, verbWidth, ...lines.map(n => n.badge + 0.24 + width(n.text, 1) * 0.62));
    return { tr, lines, span, title: width(tr.name) };
  });
  const count = Math.ceil((T.out + 0.5 - T.in) * hz) + 1;
  const single=story.layout.single_detail;
  // 正片首次登场的非领跑项目临时接管详情。仅调整排版，不改变队列或事件时刻。
  const entrySpan=(story.layout.entry_detail_beats ?? 0)*story.beat;
  const arrivals=single && entrySpan>0 ? tracks.filter(tr=>tr.bornT!=null)
    .sort((a,b)=>a.bornT-b.bornT) : [];
  const debutAt = t => {
    const tr = arrivals.findLast(tr=>tr.bornT-0.2<=t);
    return tr && t<tr.bornT+entrySpan && !story.retiredAt(tr,t) ? tr.id : null;
  };
  // 每帧只分配一处展开区域。交接时先收起前一颗，再展开下一颗。
  const owners = single ? Array.from({length:count},(_,i)=>{
    const t=T.in+i/hz;
    let best=-Infinity, id=null;
    for (const tr of tracks) {
      const pos=story.pos(tr,t,[]);
      if (story.retiredAt(tr,t) || pos[4]<0.6 || pos[0]<=best) continue;
      id=tr.id; best=pos[0];
    }
    return debutAt(t) ?? id;
  }) : null;
  const emphasis = (i,id) => {
    if (!single) return 1;
    if (owners[i]!==id) return 0;
    for(let j=1;j<=11;j++) if(owners[i-j]!==id || owners[i+j]!==id) return smooth((j-1)/10);
    return 1;
  };
  const frames = [];
  for (let i = 0; i < count; i++) {
    const t = T.in + i / hz, cam = story.camAt(t), day = story.dayAt(t), rev = t < T.rw1;
    const heads = [];
    for (const item of items) {
      const { tr } = item, a = story.pos(tr, t, []), p = [];
      if (a[4] < 0.001 || !project(cam, a[0], a[1], a[2], p)) continue;
      heads.push({ ...item, x: p[0], y: p[1], depth: p[2], along: a[0], visibility: a[4], retired: story.retiredAt(tr, t) });
    }
    const front = Math.max(-35, ...heads.filter(h => !h.retired).map(h => h.along - (1 - h.visibility) * 28));
    const shot = story.shots[story.shotAt(t)];
    const debut=debutAt(t);
    const featured = shot?.born && shot.order?.[0] !== shot.born && shot.order?.length
      ? smooth(prog(t, shot.t0, shot.t0 + 0.85)) * smooth(prog(shot.t1 - t, 0, 0.58)) : 0;
    const layout = {};
    for (const h of heads) {
      const { tr, x, y, depth, visibility, lines } = h;
      const behind = Math.max(0, front - h.along), quiet = story.quietAt(tr.id, t);
      const expanded=emphasis(i,tr.id);
      const intro = debut===tr.id && behind>0.1 ? expanded*smooth(prog(behind,0.1,2.5)) : 0;
      const highlight = Math.max(intro,tr.id === shot?.born ? featured : 0);
      const level = mix(clamp(1 - behind / (keep ? 18 : 15)),0.88,intro);
      const size = clamp(L.size[0] * Math.pow(28 / depth, 0.46), L.size[1], L.size[2]) * (keep ? 0.55+0.45*level*level : 0.54 + 0.46 * level) * (0.88+0.12*expanded);
      const leader = expanded * smooth(1 - behind / 1.65) * (1 - quiet) * (verbs.length && !h.retired ? 1 : 0);
      // 同一条航道使用固定字宽上限，换思考词、增加功能时不改变左边界。
      const left = clamp(x + 0.32 * size, 32, Math.max(32, W - 46 - mix(h.title,h.span,smooth(expanded*5)) * size));
      const clearance = tr.lunge ? 122 * smooth(prog(t,tr.bornT-0.42,tr.bornT)) * (1-smooth(prog(t,tr.bornT+0.18,tr.bornT+1.34))) : 0;
      const top = y + 28 + size * 0.15 + clearance;
      const active = lines.filter(n => rev ? n.day <= day : n.t <= t);
      const last = active.at(-1)?.t ?? -Infinity;
      const age = !active.length ? 0 : rev ? 1 : 1 - smooth(prog(t, last + 6 * bar, last + 7 * bar));
      const detail = expanded * (keep ? (active.length && !h.retired ? (0.73+0.27*age)*(1-quiet) : 0)
        : age * (1 - quiet) * mix(smooth(prog(level, 0.29, 0.67)), Number(tr.id === shot?.born), featured));
      const scroll = keep && !rev && active.length > 3 ? 1-smooth(prog(t,last,last+0.38)) : 0;
      const bottom = top + size * (1.92 + 0.92 * (keep ? smooth(leader*3) : leader) + (Math.min(3, active.length)+scroll) * smooth(detail * 8));
      const right = left + size * Math.max(h.title, h.span * smooth(Math.max(leader, detail) * 8));
      const near = smooth(prog(x, -40, 56)) * smooth(prog(W - x, 8, 105));
      const safe = smooth(prog(top, left < 550 ? 425 : 268, left < 550 ? 506 : 360)) *
        smooth(prog((right > 500 ? 1380 : 1590) - bottom, 0, 112));
      const alpha = keep ? mix(0.34+0.66*level,1,highlight*0.58)*visibility*(h.retired ? 0.75:1)*(1-quiet*0.46)
        *smooth(prog(x,-20,52))*smooth(prog(W-x,-20,52))*smooth(prog(y,L.fade[0],L.fade[1]))*smooth(prog(L.fade[2]-y,0,90))
        : mix(level, Math.max(level, 0.78), highlight) * visibility * (h.retired ? 0 : 1) * (1 - quiet * 0.9) * near * safe;
      const holdLeft = keep && (story.leftWindows.some(([id,a,b])=>id===tr.id && t>=a && t<b)
        || story.shots.some(s=>story.own(s,'left')?.includes(tr.id) && t>=s.t0-0.84 && t<s.t1));
      const fixed = keep && (intro>0 || tr.lunge || (shot?.track===tr.id && !featured && !rev));
      layout[tr.id] = { h, size, left, top, right, bottom, alpha, leader, detail, active, last, rev, behind, holdLeft, fixed, expanded, intro };
    }
    if (keep) { frames.push(layout); continue; }
    const placed = [];
    for (const a of Object.values(layout).sort((a,b) => a.behind - b.behind || b.alpha - a.alpha)) {
      for (const b of placed) {
        const gap = Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        a.alpha *= 1 - smooth(prog(b.alpha, 0.04, 0.33)) * (1 - smooth(prog(gap, 0, 80)));
      }
      if (a.behind > 0.1) for (const b of heads) {
        if (b === a.h || b.along < a.h.along) continue;
        const gap = Math.hypot(Math.max(a.left - b.x, b.x - a.right, 0), Math.max(a.top - b.y, b.y - a.bottom, 0));
        a.alpha *= 1 - b.visibility * (1 - smooth(prog(gap, 24, 94)));
      }
      placed.push(a);
    }
    frames.push(layout);
  }
  if (keep) reserveLabels(frames,W,L);
  // 对称加权，短暂露出的缝隙不会突然亮起。优先计算避让，再做淡入淡出。
  for (let i = 0; i < frames.length; i++) for (const [id, a] of Object.entries(frames[i])) {
    let light = 0, lead = 0, detail = 0, nameLight=0;
    for (let k = -12; k <= 12; k++) {
      const b = frames[i + k]?.[id], w = (13 - Math.abs(k)) / 169;
      if (b) { light += b.alpha * w; lead += b.leader * w; detail += b.detail * w; nameLight+=(b.nameAlpha??b.alpha)*w; }
    }
    if (!Number.isFinite(light + lead + detail)) throw new Error('标签亮度无效：' + id + '，帧号 ' + i);
    a.light = Math.min(clamp(light), a.alpha); a.prompt = Math.min(clamp(lead),a.expanded); a.stack = Math.min(clamp(detail),a.expanded);
    a.nameLight=Math.min(clamp(nameLight),a.nameAlpha??a.alpha);
  }
  // 交叉前就收暗，完全错开才重新亮起。只向下限制亮度，避免平均值将重叠的字重新显示出来。
  for (const tr of tracks) for (const dir of [1,-1]) {
    let prev = 0, namePrev=0;
    for (let i = dir > 0 ? 0 : count-1; i >= 0 && i < count; i+=dir) {
      const a = frames[i][tr.id];
      prev = a ? (a.light = Math.min(a.light, prev + 0.059)) : 0;
      namePrev=a ? (a.nameLight=Math.min(a.nameLight,namePrev+0.059)) : 0;
    }
  }

  return (ctx, t, info) => {
    const layout = frames[clamp(Math.round((t - T.in) * hz), 0, frames.length - 1)];
    const shot = Math.max(0, story.shotAt(t));
    ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const item of Object.values(layout).sort((a,b) => b.behind - a.behind)) {
      const { h, size, left, top, light, prompt, stack, active, last, rev } = item;
      const tr = h.tr, alpha = light * info.alpha;
      if (item.nameLight * info.alpha < 0.008) continue;
      ctx.save(); ctx.translate(left, top); ctx.scale(size / 100, size / 100);
      ctx.shadowColor = '#020513'; ctx.shadowBlur = 9; ctx.shadowOffsetY = 2;
      if (item.expanded>0) {
        ctx.globalAlpha = alpha * 0.93 * item.expanded; ctx.fillStyle = tr.color; ctx.font = '500 54px "Han Demo"';
        ctx.fillText(tr.sub || '', 0, 29);
      }
      ctx.globalAlpha = item.nameLight * info.alpha; ctx.fillStyle = '#f6f8fc'; ctx.font = fonts[0]; ctx.fillText(tr.name, 0, 117+(item.nameY||0)*100/size);
      if (item.expanded===0) { ctx.restore(); continue; }
      const promptHeight = smooth(prog(prompt,0,0.6));
      if (prompt > 0.28 && verbs.length) {
        ctx.globalAlpha = alpha * smooth(prog(prompt,0.28,1)); ctx.font = '700 51px "Mono Demo", "Segoe UI Symbol"';
        ctx.fillStyle = '#ff9d7c'; ctx.fillText(spin[Math.floor(t / 0.12) % spin.length], 0, 213);
        ctx.fillStyle = '#ffcdb9'; ctx.fillText(verbs[shot % verbs.length], 79, 213);
      }
      const u = rev ? 1 : smooth(prog(t, last, last + 0.38));
      const start = Math.max(0, active.length - 3);
      for (let j = Math.max(0, start - 1); j < active.length; j++) {
        const n = active[j], slot = j - start + (start ? 1 - u : 0);
        const y = 231 + promptHeight * 92 + slot * 100, badge = n.badge * 100;
        const opacity = rev ? smooth(prog(story.dayAt(t) - n.day, -1, 9)) : smooth(prog(t, n.t, n.t + 0.35));
        const room = smooth(prog(L.floor - top - y * size / 100, 0, 80));
        const a = room * alpha * stack * opacity * (1 - smooth(-slot * 2.6)) * mix(0.56, 1, clamp(1 - (active.length - j - 1) * 0.5));
        if (a < 0.01) continue;
        ctx.globalAlpha = a; ctx.shadowBlur = 0;
        if (badge) {
          ctx.fillStyle = n.tint || tr.color; ctx.beginPath(); ctx.roundRect(0, y - 38, badge, 76, 15); ctx.fill();
          ctx.fillStyle = '#10141c'; ctx.font = '700 51px "Han Demo"'; ctx.fillText(n.tag, 19, y);
        }
        ctx.shadowBlur = 8; ctx.fillStyle = '#f0f3fd'; ctx.font = '600 62px "Han Demo"';
        ctx.fillText(n.text, badge ? badge + 24 : 0, y);
      }
      ctx.restore();
    }
    ctx.restore();
  };
}
