// 「小节:拍」到秒的换算。拍点来自成曲的分析结果，画面跟着实际的拍子走。
export function makeClock(an) {
  const { phase, beat_sec: beat, downbeat_mod4: down } = an;
  const at = (spec) => {
    if (typeof spec === 'number') return phase + (down + 4 * spec) * beat; // 只给小节号
    const [b, k = '1'] = String(spec).split(':');
    return phase + (down + 4 * +b + (+k - 1)) * beat;
  };
  return { at, beat, bar: beat * 4, bpm: 60 / beat };
}
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
export const mix = (a, b, k) => a + (b - a) * k;
export const prog = (t, a, b) => clamp((t - a) / (b - a));
// 确定性的伪随机，0–1
export const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// 打字：第 k 个字符敲下的时刻。间隔略有长短，像人在敲。
export function keyTimes(a, b, n, seed = 1) {
  const step = (b - a) / n;
  return Array.from({ length: n }, (_, k) => a + (k + 0.35 + 0.5 * hash(seed * 31 + k)) * step);
}
export const typedCount = (times, t) => { let n = 0; while (n < times.length && times[n] <= t) n++; return n; };
