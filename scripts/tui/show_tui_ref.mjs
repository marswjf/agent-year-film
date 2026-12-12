// 把 capture_claude_tui.mjs 存下的画面按行打印出每一段文字的颜色和样式，供重绘时对照。
// 用法：node <技能目录>/scripts/tui/show_tui_ref.mjs <名称> [画面序号，默认最后一个] [只看包含这段文字的行]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd(); // 在项目根目录运行
const [name, idx, filter] = process.argv.slice(2);
const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'design', 'terminal-ref', `${name}.json`), 'utf8'));
const shot = ref.shots[idx === undefined || idx === '-' ? ref.shots.length - 1 : +idx];
console.log(`画面 ${shot.at} ms ${shot.note || ''}，光标 ${shot.cursor.x},${shot.cursor.y}，共 ${ref.shots.length} 个画面`);
const vis = (s) => [...s].map((c) => {
  const p = c.codePointAt(0);
  return p >= 0xe000 && p <= 0xf8ff ? `<${p.toString(16).toUpperCase()}>` : c;
}).join('');
shot.lines.forEach((runs, y) => {
  if (!runs.length) return;
  if (filter && !shot.text[y].includes(filter)) return;
  console.log(`-- 行 ${y}`);
  for (const r of runs) {
    const st = [r.fg && `字 ${r.fg}`, r.bg && `底 ${r.bg}`, r.b && '粗', r.d && '暗', r.i && '斜', r.u && '线', r.inv && '反'].filter(Boolean).join(' ');
    console.log(`   「${vis(r.t)}」 ${st}`);
  }
});
