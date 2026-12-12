// 正片的合成：星空 → 彗星与动效 → 闪白 → 名字标签 → 文字层。开场和尾声的终端窗口叠在同一片星空上。
import { makeStory } from './story.js';
import { makeSky } from './sky.js';
import { makeComets } from './comets.js';
import { makeHud } from './hud.js';
import { smooth, prog } from './clock.js';

export function makeSpace({ script, text, clock, data, W, H }) {
  const story = makeStory({ script, text, clock, data, W, H });
  const sky = makeSky({ W, H, palettes: script.space.palettes, clock });
  const comets = makeComets({ story, text, W, H });
  const hud = makeHud({ story, text, W, H });
  const T = story.T;
  const collect = story.layout.collect?.map(clock.at);
  const clearFinale = story.layout.clear_finale?.map(clock.at);
  // 名字标签画在单独的一层上：靠近字幕区的那一段逐渐擦掉，字幕区里不留彗星的字
  const lab = document.createElement('canvas'); lab.width = W; lab.height = H;
  const lctx = lab.getContext('2d'), capTop = H > W ? 1625 : 872;
  const flashes = story.fx.filter((f) => f.type === 'flash' && (!collect || f.t < collect[0])).concat([{ t: T.in, k: story.layout.fleet_entry ? 0.12 : story.layout.radial ? 0.29 : 0.7 }, { t: T.out, k: collect ? 0 : 0.6 }]);

  function draw(ctx, t) {
    const cam = story.camAt(t), D = story.distAt(t), V = story.speedAt(t);
    // 终端窗口还在的时候，星空压暗一点，当作桌面
    const dim = t < T.in ? 0.72 + 0.28 * smooth(prog(t, T.dive, T.in)) : t > T.out ? 1 - 0.28 * smooth(prog(t, T.out, T.out + 1)) : 1;
    sky.draw(ctx, cam, { t, D, V, dim });
    const depart = collect ? 1 - smooth(prog(t, collect[0], collect[0] + 0.54)) : 1;
    const info = comets.draw(ctx, cam, t, { D, V, toolPos: hud.toolPos, depart });
    info.depart = depart;
    let fl = 0;
    for (const f of flashes) if (t >= f.t) {
      const surge = story.shots.some(s=>s.t0===f.t && story.own(s,'lunge'));
      fl += f.k * (surge ? 0.53 : 1) * Math.exp(-(t - f.t) / 0.2);
    }
    if (fl > 0.01) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1; ctx.fillStyle = `rgba(214,226,255,${Math.min(0.92, fl)})`; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over'; }
    if (t >= T.in && t < T.out + 0.3) {
      const k = story.shotAt(t);
      info.alpha = depart * smooth(prog(t, T.in + 0.5, T.in + 1.1)) * (1 - smooth(prog(t, T.out - 0.15, T.out + 0.2)));
      // 可在点题后保持纯星空，直到光点回到终端。
      info.overlay = clearFinale ? 1 - smooth(prog(t, ...clearFinale)) : 1;
      info.alpha *= info.overlay;
      const hero = story.captions.find((c) => c.hero && t >= c.t0 && t <= c.t1 + 1.2);
      if (hero) info.alpha *= 1 - (story.layout.compact_labels ? 1 : 0.82) * smooth(prog(t, hero.t0 + 0.2, hero.t0 + 1.6)) * (1 - smooth(prog(t, hero.t1 - 0.4, hero.t1 + 1.2)));
      lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.globalCompositeOperation = 'source-over'; lctx.globalAlpha = 1; lctx.clearRect(0, 0, W, H);
      if (info.alpha > 0) comets.labels(lctx, t, info, k >= 0 ? story.shots[k].track : null);
      lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.globalCompositeOperation = 'destination-out'; lctx.globalAlpha = 1; lctx.shadowBlur = 0;
      const g = lctx.createLinearGradient(0, capTop - 100, 0, capTop); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
      lctx.fillStyle = g; lctx.fillRect(0, capTop - 100, W, H - capTop + 100);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(lab, 0, 0);
      const sg = ctx.createLinearGradient(0, capTop - 70, 0, H); sg.addColorStop(0, 'rgba(2,4,10,0)'); sg.addColorStop(0.3, 'rgba(2,4,10,0.4)'); sg.addColorStop(1, 'rgba(2,4,10,0.62)');
      ctx.globalAlpha = info.alpha > 0 ? Math.min(1, info.alpha * 4) : 0; ctx.fillStyle = sg; ctx.fillRect(0, capTop - 70, W, H - capTop + 70); ctx.globalAlpha = 1;
      hud.draw(ctx, t, info);
    }
  }
  return { draw, story, seeds: collect ? comets.fleetSeeds(collect[0]) : null };
}
