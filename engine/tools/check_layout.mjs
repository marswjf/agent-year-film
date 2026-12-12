// 用实际字体和机位逐帧核查标签、终端状态栏、倒回和定格的可重现性。仅在本机执行。
//   node tools/check_layout.mjs                    横版和竖版都查
//   node tools/check_layout.mjs --layout portrait  只查一种（portrait 或 landscape）
import { launchBrowser } from './browser.mjs';
import { frameReceiver, startServer } from './server.mjs';
import assert from 'node:assert/strict';

const only = process.argv[process.argv.indexOf('--layout')+1], layouts = process.argv.includes('--layout') ? [only] : ['portrait','landscape'];
let written = 0, direct = 0;
const receiver = frameReceiver(5, 9, 1080*1920*4, () => { written++; });
assert.throws(() => receiver.accept(Buffer.alloc(0),5));
assert.throws(() => receiver.accept(Buffer.alloc(1080*1920*4),6));
assert.throws(receiver.verify);
const server = await startServer(new Map([['0',receiver.accept]]));
let browser;
try {
  browser = await launchBrowser();
  const errors = [];
  const page = await browser.newPage({viewport:{width:1080,height:1920}});
  page.on('pageerror', e => errors.push(e.message));
  const base = 'http://127.0.0.1:' + server.address().port + '/year.html?render';
  await page.goto(base + '&layout=portrait');
  await page.waitForFunction(() => window.__ready);
  await page.exposeFunction('sendFrameDirect', (i, data) => {
    direct++;
    return receiver.accept(Buffer.from(data,'base64'),i);
  });
  await page.evaluate(async () => {
    const send = window.fetch;
    let tries = 0;
    window.fetch = async (...args) => {
      const response = await send(...args);
      if (++tries === 1) throw new TypeError('模拟接收后回执丢失');
      return response;
    };
    await window.renderFrame(5,'/frame?w=0');
    await window.renderFrame(6,'/frame?w=0');
    await window.flushFrames();
    window.fetch = async () => { throw new TypeError('模拟连续传输失败'); };
    await window.renderFrame(7,'/frame?w=0');
    await window.flushFrames();
    window.fetch = async (...args) => {
      await send(...args);
      throw new TypeError('模拟重复丢失回执');
    };
    await window.renderFrame(8,'/frame?w=0');
    await window.flushFrames();
    window.fetch = send;
    if (tries !== 3) throw new Error('重试次数异常');
  });
  receiver.verify();
  assert.equal(written,4);
  assert.equal(direct,2);
  for (const layout of layouts) {
  await page.goto(base + '&layout=' + layout);
  await page.waitForFunction(() => window.__ready);
  const result = await page.evaluate(async (P) => {
    const W=P?1080:1920, H=P?1920:1080, low=P?1450:930, high=P?430:130;
    const [script,text,an,data] = await Promise.all(['design/year/script','design/year/text','data/music_analysis','data/year'].map(async s => (await fetch(s+'.json')).json()));
    const { makeStory, project } = await import('/src/year/story.js');
    const { makeClock } = await import('/src/year/clock.js');
    const { makeCompactLabels } = await import('/src/year/compact_labels.js');
    const { width, COLS, ROWS } = await import('/src/year/term.js');
    if (P) { Object.assign(script.opening,script.opening_v); Object.assign(text.captions,text.captions_v); Object.assign(text.terminal.steps,text.terminal.steps_v); }
    const clock = makeClock(an), story = makeStory({script,text,data,clock,W,H});
    const {T} = story, cfg = (P && script.window_v) || script.window;
    const checks = (condition, message) => { if (!condition) throw new Error(message); };
    const firstKey=Math.min(...window.__keys.map(k=>k.t));
    const wait=cfg?.cover_exit ? firstKey-clock.at(cfg.cover_exit[1]) : null;
    if (cfg?.cover_exit && (text.terminal.cover||text.terminal.cover_v)) checks(wait>=0,'窗口展开之前已开始敲键');
    const samples = [], prototype=CanvasRenderingContext2D.prototype, drawText=prototype.fillText;
    const sample = t => {
      samples.length=0;
      prototype.fillText=function(value,x,y,...args) {
        const m=this.getTransform();
        if (this.globalAlpha>0.05 && value) samples.push({value,y:Math.round(m.b*x+m.d*y+m.f),a:this.globalAlpha});
        return drawText.call(this,value,x,y,...args);
      };
      try { window.__draw(t); } finally { prototype.fillText=drawText; }
    };
    const [year,title,,motto]=(text.terminal.cover||text.terminal.cover_v)||[];
    if (cfg?.sync_cover_fade && motto) {
      const [from,to]=cfg.cover_hide.map(clock.at);
      for (const t of [from-0.25,(from+to)/2,to+0.04]) {
        sample(t);
        const alpha=[year,title,motto].map((v,i)=>samples.find(s=>s.value===v && (i===2 ? s.y>low : s.y<high))?.a??0);
        checks(Math.max(...alpha)-Math.min(...alpha)<0.001 && (t<to ? alpha[0]>0.2 : alpha[0]===0),'标题和题记退场不同步');
      }
    }
    if (cfg?.coda_motto && motto) {
      const [from,to]=cfg.coda_motto.map(clock.at);
      for(const t of [from-0.2,to+0.2,clock.at(script.coda.off)-0.3]) {
        sample(t);
        checks(samples.some(s=>s.value===motto && s.y>low && s.a>0.9)===(t>to),'尾声题记位置或时刻不符');
      }
    }
    for(const [id,caption] of Object.entries((P && text.captions_v)||{})) {
      const c=story.captions.find(item=>item.id===id);
      if(!caption.includes('\n') || c?.hero) continue;
      sample((c.t0+c.t1)/2);
      const lines=new Map();
      for(const {value,y} of samples) if(y>1680) lines.set(y,(lines.get(y)||'')+value);
      checks([...lines.values()].join('\n')===caption.replaceAll('**',''),'字幕断行与原文不符：'+id);
    }
    if (cfg?.clear_finale) {
      const hero=story.captions.find(c=>c.hero);
      for(const t of [clock.at(cfg.clear_finale[1])+0.35,hero?.t1+0.5,T.out-0.2].filter(Number.isFinite)){
        if (t>=T.out) continue;
        sample(t);
        const unwanted=[text.hud.counter,...story.tracks.map(tr=>tr.name),...story.nodes.map(n=>n.text)];
        checks(!samples.some(s=>unwanted.includes(s.value)),'点题后仍有标签或角落信息');
      }
    }
    for (const key of Object.keys(text.terminal.statusline)) {
      const fields = text.terminal.statusline[key].flat().map(x=>x.replace(/\[[^\]]*\]\s*/, ''));
      if (cfg?.status_rows) for (const ids of cfg.status_rows) {
        checks(3 + ids.reduce((a,i) => a + width(fields[i]) + 1,0) <= COLS, '状态栏超宽：' + key);
      }
    }
    for (const step of Object.values(text.terminal.steps || {})) {
      if (!Array.isArray(step)) continue;
      checks(width(step[0])+2<=COLS && step[1].split('\n').every(line=>width(line)+5<=COLS), '会话文字超宽');
    }
    const issues = [], changes = [], collisions = [], ctx = document.createElement('canvas').getContext('2d');
    const draw = cfg?.compact_labels && makeCompactLabels(story,text,W,H);
    const coverage=[];
    if (draw && cfg.single_detail && cfg.entry_detail_beats>0) {
      for (const tr of story.tracks) {
        if (tr.bornT==null) continue;
        const stop=Math.min(tr.bornT+cfg.entry_detail_beats*story.beat,
          ...story.tracks.filter(x=>x.bornT>tr.bornT).map(x=>x.bornT-0.2),
          cfg.clear_finale ? clock.at(cfg.clear_finale[0]) : T.out);
        const rows=story.nodes.filter(n=>n.id===tr.id && n.type==='feature' && !n.card && n.t>=tr.bornT && n.t<stop-0.46);
        if (stop-tr.bornT<0.5) continue;
        const visible = (time,value) => {
          const drawn=[];
          ctx.fillText=function(s) { if(this.globalAlpha>0.14) drawn.push(s); };
          draw(ctx,time,{alpha:1});
          return drawn.includes(tr.name) && (!value || drawn.includes(value));
        };
        checks(visible(tr.bornT+0.4,tr.sub),'入场项目未展开：'+tr.id);
        for(const n of rows) checks(visible(n.t+0.38,n.text),'入场功能未显示：'+tr.id+' '+n.text);
        coverage.push([tr.id,rows.length]);
      }
    }
    let previous = {}, maxJump = 0, visited = 0, printed = 0, maxX = 0;
    const titles = new Set(story.tracks.map(t=>t.name));
    const course = {前进反向:0,尾迹反向:0,检查尾迹:0,片头角度:Math.round(-story.entryAngle*180/Math.PI),主星最大跳移:0,主星暗帧:0,后排可读:0,后排在场:0};
    const lastOffsets=new Map(), dark={}, blocked={};
    const titleOffsets=new Map();
    let current, t, blocks, details;
    const badges=new Set(story.nodes.filter(n=>n.tag).map(n=>n.tag));
    const subs=new Set(story.tracks.filter(tr=>tr.sub).map(tr=>tr.sub));
    let maxDetails=0;
    ctx.fillText = function(s,x,y) {
      const m = this.getTransform(), tx = m.a*x+m.e, ty=m.d*y+m.f;
      const w = this.measureText(s).width*m.a, a=this.globalAlpha;
      if (a < 0.008 || !s) return;
      if (subs.has(s) || badges.has(s) || (Array.isArray(text.hud.lead) && text.hud.lead.includes(s))) details.add([m.e,m.f].join(','));
      maxX=Math.max(maxX,tx+w);
      if (tx < 0 || tx+w>W || ty > (P?1625:872)) issues.push([t,s,tx,ty,w]);
      if (titles.has(s) && this.font.includes('100px')) { current[s]=a; printed++; titleOffsets.set(s,[tx,ty]); }
      const half = m.d*parseFloat(this.font.split('px')[0].split(' ').at(-1))*0.48;
      if (a>0.2) {
        for(const b of blocks) if (b.r>tx && tx+w>b.l && Math.abs(b.y-ty)<half+b.h) collisions.push([t,s,b.s]);
        blocks.push({s,l:tx,r:tx+w,y:ty,h:half});
      }
    };
    for (let frame=Math.ceil(T.in*30);frame<Math.floor(T.out*30);frame++) {
      t=frame/30; current={}; blocks=[]; details=new Set(); visited++;
      if(cfg?.rewind_fleet && t>T.rw0 && t<T.rw1) {
        checks(story.speedAt(t)<=0 && story.dayAt(t)<=story.dayAt(t-1/30), '倒带方向异常');
      }
      if (!draw) continue;
      draw(ctx,t,{alpha:1});
      maxDetails=Math.max(maxDetails,details.size);
      if(cfg?.single_detail) checks(details.size<=1,'同帧展开多个项目');
      if (cfg?.forward_motion) {
        const cam=story.camAt(t);
        const visible=[];
        for (const tr of story.tracks) {
          const head=story.pos(tr,t,[]), prev=story.pos(tr,t-1/30,[]), p=[];
          if (head[4]<0.1 || !project(cam,...head.slice(0,3),p) || p[0]<0 || p[0]>W || p[1]<0 || p[1]>H) continue;
          if(t>T.rw1+0.1 && prev[4]>0.1 && head[0]-prev[0]+story.distAt(t)-story.distAt(t-1/30)<-0.0001) course.前进反向++;
          const direction=story.heading(tr,t);
          for(const age of [0.06,0.3,0.8,1.4]) {
            const q=[], tail=story.wakeAt(tr,t,age,head[0],[]);
            if(t-age<T.in || tail[4]<0.05 || !project(cam,...tail.slice(0,3),q)) continue;
            course.检查尾迹++;
            if ((p[0]-q[0])*Math.cos(direction)+(p[1]-q[1])*Math.sin(direction)<-0.001) course.尾迹反向++;
          }
          if (t<T.rw1 || t>T.out-2 || head[4]<0.95 || story.retiredAt(tr,t)) continue;
          visible.push({tr,p,x:head[0]});
        }
        visible.sort((a,b)=>b.x-a.x);
        for (const [index,{tr,p}] of visible.entries()){
          if(p[0]<45 || p[0]>W-45 || p[1]<(P?480:60) || p[1]>(P?1320:760) || !P && p[1]<430 && (p[0]<600 || p[0]>W-500)) continue;
          const a=current[tr.name]??0;
          if(index) {
            course.后排在场++;
            if(a>=0.2) course.后排可读++;
            else { const key=Math.floor(t/4)*4; blocked[key]=(blocked[key]||0)+1; }
          } else if(a<0.25) { course.主星暗帧++; dark[Math.floor(t)]=(dark[Math.floor(t)]||0)+1; }
          if(a<0.2) continue;
          const [x,y]=titleOffsets.get(tr.name), last=lastOffsets.get(tr.name);
          if(!index && last?.frame===frame-1) course.主星最大跳移=Math.max(course.主星最大跳移,Math.round(Math.hypot(x-p[0]-last.x,y-p[1]-last.y)));
          lastOffsets.set(tr.name,{frame,x:x-p[0],y:y-p[1]});
        }
      }
      for (const s of titles) {
        const jump=Math.abs((current[s]||0)-(previous[s]||0));
        if (frame>Math.ceil(T.in*30)) maxJump=Math.max(maxJump,jump);
        if(jump>0.14) changes.push([t,s,jump]);
      }
      previous=current;
    }
    Object.assign(course,{主星偏暗秒段:dark,后排避让秒段:blocked,同时展开上限:maxDetails,窗口停稳后首键秒数:wait,入场检查:coverage});
    const marks = [0,T.dive+0.56,(T.rw0+T.rw1)/2, ...story.fx.filter(f=>f.type==='scatter').map(f=>f.t+0.52),T.out-0.36,T.out+1.4];
    for (const time of marks) {
      const a=window.renderStill(time); window.__draw(T.in+0.8);
      checks(a===window.renderStill(time),'重复绘制不同：'+time);
    }
    if (cfg?.cover_exit && (text.terminal.cover||text.terminal.cover_v)) checks(window.renderStill(0)===window.renderStill(1/30),'封面前两帧不一致');
    return {航向:course,列数:COLS,行数:ROWS,技术栈:story.stack.length,已检查帧:visited,可见项目名:printed,最右位置:maxX,最大亮度跳变:maxJump,越界:issues.slice(0,4),亮度异常:changes.slice(0,4),标签文字重合:collisions.slice(0,4),定格复测:marks.length};
  }, layout==='portrait');
  console.log(layout, JSON.stringify(result));
  assert.deepEqual(errors,[]);
  assert.equal(result.航向.前进反向+result.航向.尾迹反向,0);
  for(const key of ['越界','亮度异常','标签文字重合']) assert.deepEqual(result[key],[]);
  }
} finally {
  await browser?.close();
  server.close();
}
