// 维护技能用：把开发工程里的框架代码同步到技能的 engine/。只在框架的开发工程里运行，使用技能做片子时用不到。
//   node .claude/skills/agent-year-film/scripts/pack-engine.mjs          （在开发工程的根目录执行）
// 只复制代码和工具；engine/ 里的示例参数（design/year、data）不动。复制后扫一遍有没有带出开发者本机的路径。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.resolve(here, '..', 'engine');
const dev = process.cwd();
if (!fs.existsSync(path.join(dev, 'src', 'year', 'space.js'))) { console.error('请在框架的开发工程根目录执行'); process.exit(1); }

const FILES = [
  'year.html',
  'tools/check_layout.mjs',
  ...fs.readdirSync(path.join(dev, 'src', 'year')).filter((f) => f.endsWith('.js') && f !== 'world.js').map((f) => `src/year/${f}`),
  ...['paths.mjs', '_paths.py', 'browser.mjs', 'server.mjs', 'serve.mjs', 'setup.mjs', 'render_year.mjs', 'render_all.mjs', 'probe_speed.mjs','analyze_music.py', 'build_year_audio.py', 'build_year_data.py', 'year_sheet.py'].map((f) => `tools/${f}`),
  'assets/fonts/CascadiaMono.ttf',
];
for (const d of ['src', 'tools']) fs.rmSync(path.join(engine, d), { recursive: true, force: true });
for (const f of FILES) {
  const to = path.join(engine, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(dev, f), to);
}
fs.mkdirSync(path.join(engine, 'assets', 'audio'), { recursive: true });
fs.writeFileSync(path.join(engine, 'package.json'), JSON.stringify({
  name: 'year-film', version: '1.0.0', private: true, type: 'module',
  description: '年度回忆短片：浏览器逐帧绘制，本机 Chrome 无头导出，ffmpeg 编码',
  scripts: { setup: 'node tools/setup.mjs', serve: 'node tools/serve.mjs', stills: 'node tools/render_year.mjs --stills', render: 'node tools/render_all.mjs' },
  dependencies: { 'playwright-core': '1.65.2' },
}, null, 2) + '\n');
fs.writeFileSync(path.join(engine, '.gitignore'), '.build/\nnode_modules/\n');

// 不该带出去的内容：本机路径，加上开发工程根目录 pack-deny.txt 里的词（一行一个，不进技能）
const deny = path.join(dev, 'pack-deny.txt');
const words = fs.existsSync(deny) ? fs.readFileSync(deny, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
const bad = [/[A-Z]:\\\\?Users/i, /\/home\/\w+/, ...words.map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))];
let hits = 0;
const scan = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  const p = path.join(d, e.name);
  if (e.isDirectory()) { scan(p); continue; }
  if (!/\.(js|mjs|py|json|html|md)$/.test(e.name)) continue;
  fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => { for (const re of bad) if (re.test(line)) { hits++; console.log(`  ${path.relative(engine, p)}:${i + 1}  ${line.trim().slice(0, 100)}`); } });
} };
scan(engine);
console.log(`已同步 ${FILES.length} 个文件 → ${engine}`);
if (hits) { console.error(`有 ${hits} 处带出了本机信息，改掉后重新同步`); process.exit(1); }
