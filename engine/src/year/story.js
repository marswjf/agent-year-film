// 故事模型：把时间表、文字和数据变成「这一刻画面上该有什么」。只算不画，不保留帧间状态。
//   彗星的位置在加载时按 60 次每秒算成表，绘制时查表；拖尾要用到「若干秒前彗星在哪」，也查这张表。
//   坐标是跟着队伍走的：x 向前（屏幕向右），y 向上，z 朝向镜头。领跑的彗星在 x = 0 附近，落后的为负。
import { clamp, smooth, mix, prog, hash } from './clock.js';

const HZ = 60, RAD = Math.PI / 180, FOCAL = 1484;
const GAPS = [0, 5.2, 9.6, 13.4, 16.8, 19.8, 22.4, 24.6]; // 第 r 名落后领跑者多少
const list = (v) => (v == null ? [] : [].concat(v));

export function makeStory({ script, text, clock, data, W = 1920, H = 1080 }) {
  const at = clock.at, bar = clock.bar, beat = clock.beat;
  const sp = script.space;
  // 版式的开关：竖版读 window_v，横版读 window。各镜只对某个版式生效的字段带后缀，竖版 _v，横版 _h
  const layout = (H > W && script.window_v) || script.window || {};
  const own = (s, key) => s[key + (H > W ? '_v' : '_h')];
  const reverse = layout.rewind_fleet;
  const forward = layout.forward_motion;
  const leftWindows=(layout.left_windows||[]).map(([id,a,b])=>[id,at(a),at(b)]);
  const start = Date.parse(data.start + 'T00:00:00Z');
  const dayOf = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - start) / 864e5);
  const DAYS = dayOf(data.end);
  const T = { dive: at(script.opening.dissolve), in: at(sp.in), rw0: at(sp.rewind[0]), rw1: at(sp.rewind[1]), out: at(sp.out), black: at(script.coda.black) };
  T.end = T.out + 4;
  const all = script.shots.map((s) => ({ ...s, track: s.track ?? null, t0: at(s.bars[0]), t1: at(s.bars[1]), day: dayOf(s.date) }));
  const intro = all.filter((s) => s.intro), shots = all.filter((s) => !s.intro);
  shots.forEach((s, i) => (s.i = i));
  const LAST = shots.length - 1;
  const shotAt = (t) => { let k = -1; for (let i = 0; i < shots.length && t >= shots[i].t0; i++) k = i; return k; };

  // ── 日期：开头停在最后一天，倒回到第一天；正片里按顺序一直向前走，每一镜的中点经过它的日期。
  //    日期比前一镜早的镜不把日期拉回头，夹在前后两镜之间匀速走过；写了 halt 的镜在那一天停一下。
  const anchors = [[T.rw1, 0]];
  { let top = 0;
    for (const s of shots) {
      if (s.day < top) continue;
      if (s.halt) anchors.push([mix(s.t0, s.t1, 0.22), s.day], [mix(s.t0, s.t1, 0.8), s.day]); else anchors.push([(s.t0 + s.t1) / 2, s.day]);
      top = s.day;
    }
    anchors.push([T.out, DAYS]); }
  const dayAt = (t) => {
    if (t < T.rw0) return DAYS;
    if (t < T.rw1) return DAYS * (1 - smooth(prog(t, T.rw0, T.rw1)));
    if (t >= T.out) return DAYS;
    let i = 0; while (i < anchors.length - 2 && t >= anchors[i + 1][0]) i++;
    const [ta, da] = anchors[i], [tb, db] = anchors[i + 1];
    return mix(da, db, tb > ta ? clamp((t - ta) / (tb - ta)) : 1);
  };
  const dayIso = (n) => new Date(start + n * 864e5).toISOString().slice(0, 10);
  const dateAt = (t) => dayIso(Math.round(dayAt(t)));
  const tokensAt = (t) => { const d = clamp(dayAt(t), 0, data.energy.length - 1), i = Math.floor(d); return data.tokens_total * Math.min(1, mix(data.energy[i], data.energy[Math.min(i + 1, data.energy.length - 1)], d - i)); };

  // ── 彗星：哪一镜立项、退场、消失
  const tracks = script.tracks.map((tr, i) => ({ ...tr, i, ...text.tracks[tr.id], rgb: [1, 3, 5].map((c) => parseInt(tr.color.slice(c, c + 2), 16)), act: data.beams?.[tr.id]?.act || null, born: -1, retire: 1e9, vanish: 1e9, enter: 'behind', from: null, span: [0.1, 1] }));
  const byId = Object.fromEntries(tracks.map((t) => [t.id, t]));
  for (const s of shots) {
    if (s.born) Object.assign(byId[s.born], { born: s.i, enter: s.enter || 'behind', from: s.from || null, span: s.born_span || (byId[s.born].star ? [-0.45, 0.02] : [0.1, 1]) });
    for (const id of list(s.retire)) byId[id].retire = s.i;
    for (const id of list(s.vanish)) byId[id].vanish = s.i;
  }
  // 推着走的那几镜里，推的一方名字变淡、功能和术语收起来，不抢主角的位置。连着的几镜并成一段
  const quiet = {};
  for (const s of shots) for (const id of list(s.push)) { const q = (quiet[id] ||= []); if (q.length && q[q.length - 1][1] >= s.t0 - 0.01) q[q.length - 1][1] = s.t1; else q.push([s.t0, s.t1]); }
  const quietAt = (id, t) => { let v = 0; for (const [a, b] of quiet[id] || []) v = Math.max(v, smooth(prog(t, a + 0.1 * bar, a + bar)) * (1 - smooth(prog(t, b - 0.1 * bar, b + 0.5 * bar)))); return v; };
  const stateIn = (tr, k) => (tr.born < 0 || k < tr.born ? 'none' : k >= tr.vanish ? 'gone' : k >= tr.retire ? 'retired' : 'alive');
  const actAt = (tr, day) => (tr.act ? tr.act[clamp(Math.round(day), 0, tr.act.length - 1)] : 0.6);

  // 每一镜里各彗星该在的位置：写了 order 的按 order，其余按当时的活跃度排
  const targets = shots.map((s, k) => {
    const alive = tracks.filter((tr) => stateIn(tr, k) === 'alive');
    const head = list(own(s,'order') ?? s.order).filter((id) => alive.includes(byId[id]));
    if (!head.length && s.track && alive.includes(byId[s.track])) head.push(s.track);
    const order = head.concat(alive.filter((tr) => !head.includes(tr.id)).sort((a, b) => actAt(b, s.day) - actAt(a, s.day)).map((tr) => tr.id));
    const out = {}, push = list(s.push);
    let rk = 0;
    order.forEach((id, r) => {
      const tr = byId[id], pi = r > 0 ? push.indexOf(id) : -1;
      if (pi >= 0) { // 推着走：贴在领跑者身后一点，不参与排名
        out[id] = { x: -(2.3 + 1.5 * pi), y: tr.lane[0], z: tr.lane[1], e: clamp(0.5 + 0.5 * actAt(tr, s.day), 0.6, 1.1), r, wa: 0.22 };
        return;
      }
      let x = -GAPS[Math.min(rk++, GAPS.length - 1)];
      if (s.duel && r >= 1) x += GAPS[1] - 1.7; // 胶着：前两名只差一点
      x = x * (own(s,'gap') ?? 1) + (id === s.born ? own(s,'lunge') ?? 0 : 0);
      const e = tr.star ? 1.3 : clamp(0.5 + 0.5 * actAt(tr, s.day) + (id === s.track ? 0.28 : 0) + (r === 0 ? 0.12 : 0), 0.45, 1.3);
      // wa：这一镜里前后游移的幅度。领跑的稳一些；胶着的两颗幅度大，会来回换位
      out[id] = { x, y: tr.lane[0], z: tr.lane[1], e, r, wa: s.duel && r < 2 ? 1.05 : r === 0 ? 0.4 : 1.0 };
    });
    tracks.filter((tr) => stateIn(tr, k) === 'retired').forEach((tr, j) => {
      out[tr.id] = { x: -(GAPS[Math.min(order.length, 7)] + 6 + 3.2 * j), y: tr.lane[0] * 1.3, z: tr.lane[1] - 4, e: 0.28, r: 99, wa: 0.3 };
    });
    return out;
  });

  // 关键帧 → 位置表
  const K = (t, p, v = 1, vc = '') => ({ t, x: p.x, y: p.y, z: p.z, e: p.e, wa: p.wa ?? 0.4, v, vc });
  const invDay = (day) => { let a = T.rw0, b = T.rw1; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (dayAt(m) > day) a = m; else b = m; } return a; };
  const N = Math.ceil((T.end - T.in) * HZ) + 2;
  for (const tr of tracks) {
    const keys = [];
    const fin = tr.born >= 0 ? targets[LAST][tr.id] : null;
    if (fin) { // 预览：全年走完时的队形；倒回时按立项的先后退场
      const ta = T.in + (0.2 + 0.2 * Math.min(fin.r, 5)) * bar, tl = Math.min(invDay(shots[tr.born].day + 2), T.rw1 - 0.7);
      const approach = layout.fleet_entry ? { ...fin, x: fin.x - 52 } : { x: fin.x - 58, y: fin.y + 2.5, z: fin.z - 12, e: fin.e };
      keys.push(K(ta - 0.9 * bar, approach, 0), K(ta, fin, 1, 'in'));
      if (reverse) {
        // 倒带时整队先收远，再按各自出现日期沿原航道缩回。退场时不横穿屏幕。
        const end = invDay(shots[tr.born].day), start = Math.max(T.rw0, end - 1.12);
        keys.push(K(T.rw0, fin), K(start, { ...fin, x: fin.x - (start - T.rw0) * 1.6 }),
          K(end, { ...fin, x: fin.x - 36, z: fin.z - 8, e: 0.14 }, 0, 'out'));
      } else keys.push(K(tl, fin, 1), K(tl + 0.55, { ...fin, x: fin.x - 64 }, 0, 'out'));
      tr.previewT = ta;
    }
    let prev = null;
    for (let k = Math.max(0, tr.born); tr.born >= 0 && k <= LAST; k++) {
      const s = shots[k], p = targets[k][tr.id];
      if (k >= tr.vanish) { // 被追上，落后一点，随后爆开
        // 写了 vanish_beat 时，它先领跑到那一拍之前，把这一镜的条目亮完，交接压缩在最后一拍多
        const tv = s.t0 + (s.vanish_beat ?? 4) * beat, hold = s.vanish_beat ? 0.36 : 1.15, back = s.vanish_beat ? -2.4 : -3.6;
        keys.push(K(tv - hold * bar, prev), K(tv, { ...prev, x: back, e: 1.5 }), K(tv + 0.3, { ...prev, x: back - 0.6, e: 0 }, 0, 'out'));
        tr.vanishT = tv;
        break;
      }
      if (k === tr.born) {
        if (tr.enter === 'ignite') { keys.push(K(s.t0 - bar, { ...p, e: 0.02 }, 0), K(s.t0 - 0.04, { ...p, e: 0.12 }, 0.55), K(s.t0 + 0.14, p, 1)); tr.bornT = s.t0; }
        else {
          const tb = s.t0 + tr.span[0] * bar, ta = s.t0 + tr.span[1] * bar;
          const src = tr.from && targets[k][tr.from] ? { ...targets[k][tr.from] } : { x: p.x - (tr.star ? 62 : 46), y: p.y + (tr.lane[0] >= 0 ? 3.4 : -2.4), z: p.z - (tr.star ? 22 : 16) };
          if (own(s,'lunge')) tr.lunge = own(s,'lunge');
          const entry = tr.lunge ? { ...p, x: p.x - 25 } : src;
          keys.push(K(tb, { ...entry, e: p.e }, 0), K(ta, p, 1, 'in'));
          tr.bornT = ta;
        }
      } else {
        // 前排保持航速，后排先加速。新领跑者赶到时镜头才跟进，原来的领跑者逐步转入跟随。
        const change = forward && prev.r === 0 && p.r > 0 && tr.retire !== k;
        const chase = forward && p.r === 0 && prev.r > 0;
        // 主角延后爆开的镜，接替它的彗星在爆开前才冲上来
        const swap = s.vanish && s.vanish_beat ? s.t0 + s.vanish_beat * beat : 0;
        if (swap) keys.push(K(swap - 0.42 * bar, prev), K(swap + (chase ? 0.2 : 0.5) * bar, p));
        else keys.push(K(s.t0 + (change ? 0.39 : -0.15) * bar, prev),
          K(s.t0 + (change ? 1.58 : chase ? 0.64 : 0.85) * bar, p));
      }
      prev = p;
      if (k === tr.retire) tr.retireT = s.t0 + 0.5 * bar;
    }
    if (prev && !tr.vanishT) keys.push(K(T.end + 1, prev));
    keys.sort((a, b) => a.t - b.t);
    tr.keys = keys;
    const tab = (tr.tab = new Float32Array(N * 5));
    let j = 0;
    for (let n = 0; n < N; n++) {
      const t = T.in + n / HZ, o = n * 5;
      if (!keys.length || t < keys[0].t) continue;
      while (j < keys.length - 2 && t >= keys[j + 1].t) j++;
      const a = keys[j], b = keys[Math.min(j + 1, keys.length - 1)];
      const u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t)) : 1, w = smooth(u);
      const vw = b.vc === 'in' ? clamp(u * 4) : b.vc === 'out' ? clamp((u - 0.45) / 0.55) : w;
      const ph = tr.i * 2.1;
      tab[o] = mix(a.x, b.x, w) + mix(a.wa, b.wa, w) * (0.72 * Math.sin(t * 0.71 + ph) + 0.36 * Math.sin(t * 1.63 + ph * 0.6));
      tab[o + 1] = mix(a.y, b.y, w) + 0.1 * Math.sin(t * 0.6 + ph * 1.3);
      tab[o + 2] = mix(a.z, b.z, w) + 0.15 * Math.sin(t * 0.47 + ph * 0.7);
      tab[o + 3] = mix(a.e, b.e, w);
      tab[o + 4] = t > keys[keys.length - 1].t ? 0 : mix(a.v, b.v, vw);
    }
  }
  // 查表：out = [x, y, z, 亮度, 可见度]
  const pos = (tr, t, out) => {
    const f = clamp((t - T.in) * HZ, 0, N - 1.001), n = Math.floor(f), k = f - n, tab = tr.tab, o = n * 5;
    for (let c = 0; c < 5; c++) out[c] = tab[o + c] + (tab[o + 5 + c] - tab[o + c]) * k;
    return out;
  };
  const retiredAt = (tr, t) => tr.retireT != null && t >= tr.retireT && t >= T.rw1 || (t < T.rw1 && tr.retire <= LAST);

  // ── 前进速度与路程（星尘和拖尾都按它后退）
  const V0 = sp.speed || 9, s0 = shots[0].t0;
  const kicks = []; // 加速：装上新工具、大考冲出、收尾
  for (const s of shots) { if (s.boost) kicks.push([s.t0 + beat, 1.9, 0.9]); if (s.flash) kicks.push([s.t0, 2.6, 0.7]); if (list(s.fx).includes('surge')) kicks.push([s.t0, 1.2, 1.6]); }
  const baseSpeed = (t) => {
    if (t < T.dive) return 0.5;
    if (t < T.in) return mix(0.5, V0 * 15, Math.pow(prog(t, T.dive, T.in), 3));
    if (reverse && t >= T.rw0 - 0.55 && t < T.rw0) return V0 * (1 - smooth(prog(t, T.rw0 - 0.55, T.rw0)));
    if (reverse && t >= T.rw0 && t < T.rw1) return -V0 * 2 * smooth(prog(t, T.rw0, T.rw0 + 0.6)) * smooth(prog(T.rw1 - t, 0, 0.8));
    if (reverse && t >= T.rw1 && t < s0) return V0 * 0.3 * smooth(prog(t, T.rw1, s0));
    if (t < T.rw0) return V0 * (1 + 14 * Math.exp(-(t - T.in) / 0.45));
    if (t < T.rw1) return V0 * (1 - 5.2 * Math.sin(Math.PI * prog(t, T.rw0, T.rw1)));
    if (t < s0) return V0 * mix(1, 0.3, smooth(prog(t, T.rw1, T.rw1 + 0.6 * bar)));
    if (t < T.out) { let k = mix(0.3, 1, smooth(prog(t, s0, s0 + bar))) * (1 + 0.16 * Math.sin(t * 0.45) + 0.08 * Math.sin(t * 1.1)); for (const [tk, a, tau] of kicks) if (t >= tk) k += a * Math.exp(-(t - tk) / tau); return V0 * k; }
    return mix(V0 * (1 + 12 * Math.exp(-(t - T.out) / 0.3)), 0.5, smooth(prog(t, T.out, T.out + 1.3)));
  };
  // 坐标原点随舰队前进。按当前最大的相对减速量补足全队路程，换位时每颗仍有向前的绝对速度。
  const DN = Math.ceil((T.black + 2) * HZ) + 2, dist = new Float64Array(DN);
  const minimum = new Float32Array(DN);
  if (forward) for (const tr of tracks) {
    for (let j = 5; j < tr.tab.length; j += 5) {
      const t = T.in + j / (5 * HZ);
      if (t < T.rw1 || tr.tab[j+4] < 0.01 || tr.tab[j-1] < 0.01) continue;
      const demand = (tr.tab[j-5] - tr.tab[j]) * HZ;
      if (demand < 0) continue;
      const i = Math.floor(t * HZ);
      for (let k = -9; k <= 9; k++) minimum[i+k] = Math.max(minimum[i+k], (demand + 2.1) * (1-smooth((Math.abs(k)-2)/7)));
    }
  }
  const speedAt = t => forward && t >= s0 ? Math.max(baseSpeed(t), minimum[Math.floor(t*HZ)] ?? 0) : baseSpeed(t);
  for (let n = 1; n < DN; n++) dist[n] = dist[n - 1] + speedAt((n - 0.5) / HZ) / HZ;
  const distAt = (t) => { const f = clamp(t * HZ, 0, DN - 1.001), n = Math.floor(f); return dist[n] + (dist[n + 1] - dist[n]) * (f - n); };
  // 倒回是时间往回走，不是彗星倒着飞：尾巴仍在身后，只是光粒流向头部。所以拖尾用一份只增不减的路程，光粒的时钟在倒回时倒着走
  const fwd = new Float64Array(DN);
  for (let n = 1; n < DN; n++) fwd[n] = fwd[n - 1] + Math.abs(speedAt((n - 0.5) / HZ)) / HZ;
  const fwdAt = (t) => { const f = clamp(t * HZ, 0, DN - 1.001), n = Math.floor(f); return fwd[n] + (fwd[n + 1] - fwd[n]) * (f - n); };
  // 同一条尾迹用于亮芯和散粒。相机跟随队伍，取历史坐标时扣除这段时间的位移。
  const wakeAt = (tr,t,age,headX,out,now=fwdAt(t)) => {
    pos(tr,t-age,out);
    const travel = now - fwdAt(t-age);
    const drift = out[0]-headX;
    if (forward) {
      // 落后时保留正的前进距离。倒带时光粒沿原航道返回彗头。
      const lag = Math.max(0,drift);
      out[0] = headX + Math.min(0,drift) - 0.62 * Math.max(2.4*age, travel * 0.4, travel - lag);
    } else {
      if (reverse && t >= T.rw0 && t < T.rw1 + 0.5) out[0] = Math.min(headX,out[0]);
      out[0] -= 0.62 * travel;
    }
    return out;
  };
  const tailClock = (t) => reverse ? T.in + (distAt(t) - distAt(T.in)) / V0 : (t < T.rw0 ? t : t < T.rw1 ? T.rw0 - (t - T.rw0) * 1.4 : T.rw0 - (T.rw1 - T.rw0) * 1.4 + (t - T.rw1));

  // ── 机位：一条连续的曲线，每一镜的中点经过它的 view
  //    机位有六个数，最后一个是镜头的倾斜角（度）：横版是 0；竖版用它让队伍斜着向上飞。
  //    竖版的机位写在 view_v、views_v 里；没写的由横版的机位推算（拉远一点，倾斜 42° 到 62°）
  const PV = H > W, vk = [];
  const toV = (v, vv, k) => (PV ? vv || [v[0] * 0.6, v[1], v[2] * 1.2, 0.56, 0.45, 42 + 20 * hash(k * 2.3 + 1)] : [...v.slice(0, 5), 0]);
  sp.views.forEach((v, k) => vk.push({ t: at(v.at), v: toV(v.view, v.view_v, k + 50) }));
  for (const s of shots) {
    const tv = s.i === 0 ? s.t0 + 0.6 * bar : (s.t0 + s.t1) / 2;
    if (PV && s.views_v) for (const [f, v] of s.views_v) vk.push({ t: mix(s.t0, s.t1, f), v });
    else if (PV && s.view_v) vk.push({ t: tv, v: s.view_v });
    else if (s.views) for (const [f, v] of s.views) vk.push({ t: mix(s.t0, s.t1, f), v: toV(v, null, s.i) });
    else if (s.view) vk.push({ t: tv, v: toV(s.view, null, s.i) });
  }
  vk.sort((a, b) => a.t - b.t);
  vk.unshift({ t: T.dive, v: [vk[0].v[0] - 10, vk[0].v[1], vk[0].v[2] * 0.7, vk[0].v[3], vk[0].v[4], vk[0].v[5]] });
  vk.push({ t: T.out + 1.1, v: [72, 6, 240, 0.5, 0.42, vk[vk.length - 1].v[5]] });
  const viewAt = (t) => {
    if (t <= vk[0].t) return vk[0].v;
    if (t >= vk[vk.length - 1].t) return vk[vk.length - 1].v;
    let i = 0; while (t > vk[i + 1].t) i++;
    const a = vk[i], b = vk[i + 1], p0 = vk[Math.max(0, i - 1)], p3 = vk[Math.min(vk.length - 1, i + 2)];
    const h = b.t - a.t, u = (t - a.t) / h, u2 = u * u, u3 = u2 * u;
    return a.v.map((_, c) => {
      const m0 = (b.v[c] - p0.v[c]) / (b.t - p0.t) * h, m1 = (p3.v[c] - a.v[c]) / (p3.t - a.t) * h;
      return (2 * u3 - 3 * u2 + 1) * a.v[c] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * b.v[c] + (u3 - u2) * m1;
    });
  };
  const tmp = new Float32Array(5);
  const packAt = (t, out) => { // 队伍的位置：领跑者身后几步
    let lead = -40;
    for (const tr of tracks) { if (!tr.tab) continue; pos(tr, t, tmp); const w = tmp[4] * clamp(tmp[3] * 2.5); lead = Math.max(lead, tmp[0] - (1 - w) * 46); }
    out[0] = Math.max(lead, -3) - 2.6; out[1] = 0.1; out[2] = 0; // 队伍空着的时候镜头留在队首的位置，新来的彗星从后面飞进画面
    return out;
  };
  // 注视点以队伍为主，向这一镜的主角偏一部分（bias）。主角还在后面追、离队伍很远时不去追它，免得把别的彗星甩出画面
  const fpos = (id, t, out, bias = 0.55) => {
    if (Array.isArray(id)) { out[0] = id[0]; out[1] = id[1]; out[2] = id[2]; return out; }
    packAt(t, out);
    if (id && id !== 'pack' && byId[id]) {
      const pk = [out[0], out[1], out[2]]; pos(byId[id], t, tmp);
      const near = smooth(clamp(1 - (Math.abs(pk[0] + 2.6 - tmp[0]) - 9) / 9));
      const w = bias * smooth(clamp(tmp[4])) * near;
      for (let c = 0; c < 3; c++) out[c] = mix(pk[c], tmp[c], w);
    }
    return out;
  };
  const focusOf = (k) => (k < 0 ? 'pack' : own(shots[k],'aim') || shots[k].on || shots[k].track || 'pack');
  const fa = [0, 0, 0], fb = [0, 0, 0];
  const focusAt = (t, out) => {
    const k = shotAt(t);
    let a = k, b = k, w = 0;
    if (k + 1 <= LAST && t > shots[k + 1].t0 - 0.4 * bar) { b = k + 1; w = smooth(prog(t, shots[b].t0 - 0.4 * bar, shots[b].t0 + 0.8 * bar)); }
    else if (k >= 0 && t < shots[k].t0 + 0.8 * bar) { a = k - 1; w = smooth(prog(t, shots[k].t0 - 0.4 * bar, shots[k].t0 + 0.8 * bar)); }
    fpos(focusOf(a), t, fa, a >= 0 ? shots[a].bias : undefined); fpos(focusOf(b), t, fb, b >= 0 ? shots[b].bias : undefined);
    for (let c = 0; c < 3; c++) out[c] = mix(fa[c], fb[c], w);
    return out;
  };
  const camAt = (t) => {
    const [yaw, pitch, dist, ax, ay, roll = 0] = viewAt(t);
    const tg = focusAt(t, [0, 0, 0]);
    const yw = (yaw + 0.7 * Math.sin(t * 0.37)) * RAD, pt = (pitch + 0.4 * Math.sin(t * 0.29 + 1)) * RAD;
    const C = [tg[0] + dist * Math.sin(yw) * Math.cos(pt), tg[1] + dist * Math.sin(pt), tg[2] + dist * Math.cos(yw) * Math.cos(pt)];
    let F = [tg[0] - C[0], tg[1] - C[1], tg[2] - C[2]]; const fl = Math.hypot(...F); F = F.map((v) => v / fl);
    let R = [-F[2], 0, F[0]]; const rl = Math.hypot(...R); R = R.map((v) => v / rl);
    let U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    if (roll) { const c = Math.cos(roll * RAD), sn = Math.sin(roll * RAD), R0 = R, U0 = U; R = R0.map((v, i) => v * c - U0[i] * sn); U = R0.map((v, i) => v * sn + U0[i] * c); } // 画面逆时针转 roll 度：向右飞变成向右上飞
    return { C, F, R, U, f: FOCAL, cx: ax * W, cy: ay * H, dist, yaw, pitch, target: tg };
  };

  // ── 事件
  // 写了 date 的条目：片中日期走到那一天的时刻（日期只向前走，二分查找）
  const timeOfDay = (day) => { let a = T.rw1, b = T.out; for (let i = 0; i < 34; i++) { const m = (a + b) / 2; if (dayAt(m) < day) a = m; else b = m; } return b; };
  const nodes = [], fx = [], tools = [], hud = [];
  for (const s of shots) {
    const tr = s.track ? byId[s.track] : null;
    const texts = [...list(s.extra_before).flatMap((id) => text.nodes[id] || []), ...(text.nodes[s.id] || []), ...list(s.extra).flatMap((id) => text.nodes[id] || [])];
    const late = s.born && byId[s.born].enter !== 'ignite' && !byId[s.born].star;
    // 类型：feature 功能（挂在彗星下面，可带一句效果 effect）；tech 专业术语（彗星上方闪一下，记进右上角的技术栈）；写了 cards 的镜里功能显示成左侧卡片
    const norm = texts.map((nd) => (typeof nd === 'string' ? { text: nd } : nd));
    const feats = norm.filter((o) => (o.type || 'feature') !== 'tech'), techs = norm.filter((o) => o.type === 'tech');
    const FB = { 1: [2.5], 2: [1.5, 4.5], 3: [1, 3.3, 5.6], 4: [0.8, 2.6, 4.4, 6.2] };
    feats.forEach((o, j) => {
      const n = feats.length, b = s.feat_beats?.[j] != null ? s.feat_beats[j] : late ? 4.5 + j * (3 / Math.max(1, n)) : (FB[n] || FB[4].concat([6.9, 7.3]))[j] ?? 7;
      const tt = o.date ? timeOfDay(dayOf(o.date)) : s.t0 + b * beat;
      nodes.push({ t: tt, id: o.track || s.track, type: 'feature', text: o.text, effect: o.effect || '', stack: !!o.stack, tag: o.tag ?? text.hud.node_tag, sub: o.sub || null, card: !!s.cards, tint: s.tint || null, shot: s.id, day: o.date ? dayOf(o.date) : s.day, until: s.t1 + 0.3 * bar });
    });
    techs.forEach((o, j) => {
      const b = (late ? 5 : 2.1) + j * (late ? 1 : 1.8);
      const tt = o.date ? timeOfDay(dayOf(o.date)) : s.t0 + Math.min(b, 7.4) * beat;
      nodes.push({ t: tt, id: o.track || s.track, type: 'tech', text: o.text, role: o.role || '', shot: s.id, day: o.date ? dayOf(o.date) : s.day, until: tt + 1.5 * bar });
    });
    if (s.tool) tools.push({ t: s.t0 + beat, key: s.tool, name: text.tools[s.tool] });
    if (s.boost) fx.push({ type: 'shock', t: s.t0 + beat, id: s.track });
    if (s.flash) fx.push({ type: 'flash', t: s.t0, k: 0.5 });
    if (s.tool_spark) fx.push({ type: 'toolspark', t: s.t0 + beat, dur: 0.7, id: s.track, key: s.tool_spark }, { type: 'flare', t: s.t0 + beat + 0.7, id: s.track, k: 1.6 }, { type: 'ring', t: s.t0 + beat + 0.7, id: s.track });
    if (s.close) fx.push({ type: 'flash', t: s.t1 - 0.5 * bar, k: 0.4 }, ...tracks.filter((x) => stateIn(x, s.i) === 'alive').map((x) => ({ type: 'flare', t: s.t1 - 0.5 * bar, id: x.id, k: 2.4 })));
    for (const name of list(s.fx)) {
      if (name === 'swarm') fx.push({ type: 'swarm', t: s.t0, t1: s.t1, to: shots[s.i + 1].track });
      if (name === 'implode') fx.push({ type: 'nova', t: s.t0, id: s.track, k: 0.55 });
      if (name === 'team') fx.push({ type: 'team', t: s.t0 + beat, t1: s.t1 + bar, id: s.track });
      if (name === 'gather') { const to = s.gather_to || s.track; fx.push({ type: 'gather', t: s.t0 + 0.1 * bar, t1: s.t0 + 1.25 * bar, id: to, from: list(s.gather_from).length ? list(s.gather_from) : [s.track], day: s.day }, { type: 'nova', t: s.t0 + 1.25 * bar, id: to, k: 1.3 }, { type: 'flare', t: s.t0 + 1.25 * bar, id: to, k: 3.2 }, { type: 'flash', t: s.t0 + 1.25 * bar, k: 0.3 }); }
      if (name === 'scatter') fx.push({ type: 'scatter', t: s.t0 + 2 * beat, t1: s.t0 + 6.5 * beat, id: s.track });
      if (name === 'fan') fx.push({ type: 'fan', t: s.t0 + bar + 1.5 * beat, id: s.track });
      if (name === 'surge') fx.push({ type: 'surge', t: s.t0, t1: s.t1 + 4 * bar });
    }
  }
  for (const tr of tracks) {
    if (tr.bornT != null) { fx.push({ type: 'flare', t: tr.bornT, id: tr.id, k: tr.star ? 5 : 2.8, flicker: !!tr.star, born: true }, { type: 'ring', t: tr.bornT, id: tr.id }); hud.push({ t: tr.bornT + 0.05, text: tr.name, tag: tr.born_tag ?? text.hud.born_tag, color: tr.color, day: shots[tr.born].day }); }
    if (tr.vanishT != null) fx.push({ type: 'nova', t: tr.vanishT, id: tr.id, k: 0.9, free: true }, { type: 'flash', t: tr.vanishT, k: 0.3 });
    if (tr.previewT != null && tr.retire > LAST) fx.push({ type: 'flare', t: tr.previewT, id: tr.id, k: 2.4 }, { type: 'ring', t: tr.previewT, id: tr.id });
  }
  if (layout.compact_labels) hud.length = 0; // 功能行已经带有所属项目，去掉单独的项目行
  const stack = tools.map((tl) => ({ t: tl.t, kind: 'tool', key: tl.key, text: tl.name, day: shots[shotAt(tl.t + 0.01)]?.day ?? 0 })); // 右上角的技术栈：工具和术语
  for (const nd of nodes) {
    if (nd.type === 'tech') { stack.push({ t: nd.t, kind: 'tech', text: nd.text, role: nd.role, day: nd.day, id: nd.id }); fx.push({ type: 'merge', t: nd.t, id: nd.id, tint: '#9fe8ff', small: true }); continue; }
    fx.push({ type: 'merge', t: nd.t, id: nd.id, tint: nd.tint });
    if (nd.stack) stack.push({ t: nd.t, kind: 'tech', text: nd.text, day: nd.day, id: nd.id });
    if (!nd.card) hud.push({ t: nd.t, text: nd.text, tag: nd.tag, proj: byId[nd.id].chip || byId[nd.id].name, color: nd.tint || byId[nd.id].color, day: nd.day });
  }
  stack.sort((a, b) => a.t - b.t);
  stack.forEach((e) => (e.date = dayIso(e.day).slice(5).replace('-', '·')));
  // 领跑易主：新的领跑者身上亮一圈
  { let cur = null, since = 0;
    for (let t = s0; t < T.out; t += 0.1) {
      let best = null, bx = -1e9;
      for (const tr of tracks) { if (!tr.tab || retiredAt(tr, t)) continue; pos(tr, t, tmp); if (tmp[4] > 0.9 && tmp[0] > bx) { bx = tmp[0]; best = tr.id; } }
      if (best !== cur) { if (cur && best && t - since > 0.5) fx.push({ type: 'ring', t, id: best, lead: true }, { type: 'flare', t, id: best, k: 1.6 }); cur = best; since = t; }
    }
  }
  hud.sort((a, b) => a.t - b.t); fx.sort((a, b) => a.t - b.t); nodes.sort((a, b) => a.t - b.t);
  hud.forEach((h) => (h.date = dayIso(h.day).slice(5).replace('-', '·')));

  // 没有名字的小彗星：其余的项目，按首次出现的日期入场
  const gather = fx.find((f) => f.type === 'gather');
  const minis = (data.projects || []).map((p, j) => ({
    name: p.name, day: dayOf(p.first), domain: p.domain,
    y: (hash(j * 3.1) - 0.5) * 15, z: -5 - hash(j * 5.3) * 34, x0: -52 + hash(j * 7.7) * 80, dv: (hash(j * 9.1) - 0.4) * 1.5,
    gather: !!gather && p.domain === 'work' && dayOf(p.first) <= gather.day && hash(j * 1.7) < 0.85,
  }));

  // 字幕
  // 一条字幕从本镜开头 0.12 秒排到下一镜开头 0.12 秒：前一条淡出完，后一条接着升起，中间不留空档。
  // hero 写成小节时刻（如 "77:3"）时，点题大字到那时淡出，本镜余下的时间留给画面
  const captions = all.filter((s) => text.captions[s.id]).map((s) => ({ id: s.id, t0: s.t0 + 0.12, t1: typeof s.hero === 'string' ? at(s.hero) : s.t1 + 0.12, text: text.captions[s.id], when: text.whens?.[s.id] || '', hero: !!s.hero }));
  // 相邻两条的时间标签一样时，标签不跟着字幕淡出淡入，一直亮着
  captions.forEach((c, i) => { const a = captions[i - 1], b = captions[i + 1]; c.whenKeepIn = !!a && !a.hero && a.when === c.when && Math.abs(a.t1 - c.t0) < 0.05; c.whenKeepOut = !!b && !b.hero && b.when === c.when && Math.abs(c.t1 - b.t0) < 0.05; });
  const stats = shots.filter((s) => text.stats?.[s.id]).map((s) => ({ ...text.stats[s.id], id: s.track, t0: s.close ? s.t1 - 1.5 * bar : s.t0 + 2.6 * beat, t1: s.t1 - 0.15 * bar, value: text.stats[s.id].value.replace('{tokens}', String(+(data.tokens_total / 1e8).toFixed(1))) }));

  const heading = (tr,t) => {
    const a = pos(tr,t,[]), p = [], q = [], cam = camAt(t);
    if (!project(cam,a[0],a[1],a[2],p) || !project(cam,a[0]+1,a[1],a[2],q)) return 0;
    return Math.atan2(q[1]-p[1],q[0]-p[0]);
  };
  const first = tracks.filter(tr=>tr.previewT != null).sort((a,b)=>a.previewT-b.previewT)[0];
  const entryAngle = first ? heading(first,T.in) : 0;
  return { layout, own, leftWindows, wakeAt, heading, entryAngle, fleet: sp.fleet, T, DAYS, shots, intro, tracks, byId, minis, nodes, fx, tools, stack, hud, captions, stats, bar, beat, V0,
    energy: data.energy, tokensTotal: data.tokens_total, shotAt, dayAt, dayIso, dateAt, tokensAt, pos, retiredAt, speedAt, distAt, fwdAt, tailClock, camAt, viewAt, gather, quietAt, hudRows: clamp(sp.hud_rows || 3, 2, 6) };
}

// 透视投影：out = [屏幕 x, 屏幕 y, 到镜头的纵深]；在镜头后面时返回 false
export function project(cam, x, y, z, out) {
  const dx = x - cam.C[0], dy = y - cam.C[1], dz = z - cam.C[2];
  const d = dx * cam.F[0] + dy * cam.F[1] + dz * cam.F[2];
  out[2] = d;
  if (d < 0.6) return false;
  out[0] = cam.cx + (cam.f * (dx * cam.R[0] + dy * cam.R[1] + dz * cam.R[2])) / d;
  out[1] = cam.cy - (cam.f * (dx * cam.U[0] + dy * cam.U[1] + dz * cam.U[2])) / d;
  return true;
}
