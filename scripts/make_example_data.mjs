// 生成示例工程的数据 engine/data/year.json（虚构的一年）。真实的片子用 engine/tools/build_year_data.py 从采集结果生成。
//   node make_example_data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '..', 'engine', 'data', 'year.json');
const start = '2026-01-01', end = '2026-12-31', through = '2026-12-31';
const DAY = 864e5, t0 = Date.parse(start + 'T00:00:00Z');
const dayOf = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - t0) / DAY);
const iso = (n) => new Date(t0 + n * DAY).toISOString().slice(0, 10);
const N = dayOf(end) + 1;
const rnd = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// 每条主线：若干个活跃期（中心日期、宽度、强度）
const bumps = {
  notes: [['2026-01-12', 18, 1], ['2026-02-12', 14, 0.7], ['2026-06-01', 10, 0.25]],
  report: [['2026-03-15', 14, 0.8], ['2026-04-14', 16, 1], ['2026-08-01', 30, 0.35], ['2026-11-20', 20, 0.4]],
  bot: [['2026-05-22', 14, 0.9], ['2026-06-20', 16, 1], ['2026-08-16', 12, 0.7], ['2026-12-10', 14, 0.5]],
  data: [['2026-07-08', 10, 0.9], ['2026-09-14', 9, 1], ['2026-10-20', 20, 0.5], ['2026-12-01', 20, 0.45]],
  share: [['2026-11-05', 12, 0.8], ['2026-12-12', 14, 1]],
};
const beams = {};
const daily = new Array(N).fill(0);
for (const [id, list] of Object.entries(bumps)) {
  const raw = Array.from({ length: N }, (_, d) => list.reduce((s, [c, w, a]) => s + a * Math.exp(-(((d - dayOf(c)) / w) ** 2)), 0));
  const top = Math.max(...raw);
  beams[id] = { inputs: Math.round(raw.reduce((a, b) => a + b, 0) * 40), act: raw.map((v) => +Math.pow(v / top, 0.6).toFixed(3)) };
  raw.forEach((v, d) => (daily[d] += v * (0.6 + 0.8 * rnd(d * 3.3 + id.length))));
}
// 用量逐月放大：越到后面用得越多
const grow = daily.map((v, d) => v * (0.15 + 2.2 * (d / N) ** 1.6));
const total = grow.reduce((a, b) => a + b, 0);
let acc = 0;
const energy = grow.map((v) => +((acc += v) / total).toFixed(4));
const names = ['reading-notes', 'notes-search', 'weekly-digest', 'weekly-report', 'ticket-reader', 'home-ledger', 'receipt-ocr', 'budget-alert', 'kpi-board', 'board-etl',
  'migrate-check', 'rollback-plan', 'smoke-test', 'team-scripts', 'onboarding-book', 'photo-sorter', 'nas-backup', 'router-rules', 'kid-math-cards', 'trip-planner',
  'resume-polish', 'meeting-notes', 'pdf-splitter', 'invoice-rename', 'rss-reader', 'garden-log', 'bike-fit', 'movie-list', 'recipe-box', 'wifi-map', 'desk-clock', 'year-film'];
const dom = (i) => (i < 3 || [5, 6, 7, 15, 16, 17, 18, 19, 25, 26, 27, 28, 29, 30].includes(i) ? 'home' : [3, 4, 8, 9, 10, 11, 12, 13, 14, 20, 21].includes(i) ? 'work' : 'other');
const projects = names.map((name, i) => ({ name, first: iso(Math.min(N - 8, Math.round(4 + (i / names.length) * (N - 20) + (rnd(i * 9.7) - 0.5) * 22))), domain: dom(i) })).sort((a, b) => a.first.localeCompare(b.first));

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ start, end, through, energy, active: grow.map((v) => (v > 0.02 ? 1 : 0)), tokens_total: 12300000000, beams, projects }));
console.log(`示例数据 → ${out}（${N} 天，${projects.length} 个项目）`);
