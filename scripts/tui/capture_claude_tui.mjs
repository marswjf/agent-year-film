// 在伪终端里启动本机的 Claude Code，按时刻把屏幕内容连同颜色存成 JSON，作为片中终端重绘的依据。
// 默认不发送任何输入，只取启动后的界面；--send 会把文字当作提问发出去（会产生一次真实请求）。
// 用法：
//   node <技能目录>/scripts/tui/capture_claude_tui.mjs --name bypass --args "--dangerously-skip-permissions" --shots 4000,9000
//   node <技能目录>/scripts/tui/capture_claude_tui.mjs --name ask --send "读一下 CLAUDE.md 的前三行，用一句话回答" --send-at 7000 --shots 6000,7600,9000,12000,20000,30000
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd(); // 在项目根目录运行，结果存到这个项目的 design/terminal-ref/
function load(name) { // 依赖依次在工程目录和它的构建目录的 node_modules 里找
  for (const base of [ROOT, path.join(ROOT, '.build'), process.env.BUILD_ROOT ? path.join(process.env.BUILD_ROOT, path.basename(ROOT)) : ROOT]) { try { return createRequire(path.join(base, 'node_modules') + path.sep)(name); } catch { /* 换下一处 */ } }
  throw new Error(`找不到依赖 ${name}，先在工程目录运行 npm install --no-save @lydell/node-pty @xterm/headless`);
}
const pty = load('@lydell/node-pty');
const { Terminal } = load('@xterm/headless');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
}
const name = arg('name', 'shot');
const cols = +arg('cols', 120);
const rows = +arg('rows', 36);
const cwd = arg('cwd', ROOT);
// 要抓取的程序：默认找本机的 Claude Code；别的编码助手用 --exe 指定它的可执行文件
const winExe = process.env.USERPROFILE ? path.join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe') : '';
const exe = arg('exe', winExe && fs.existsSync(winExe) ? winExe : 'claude');
const extra = (arg('args', '') || '').split(' ').filter(Boolean);
const shots = arg('shots', '4000,8000').split(',').map(Number).sort((a, b) => a - b);
const send = arg('send', '');
const sendAt = +arg('send-at', 6000);
const outDir = path.join(ROOT, 'design', 'terminal-ref');
fs.mkdirSync(outDir, { recursive: true });

// 本脚本自己运行在 Claude Code 里时，去掉会让子进程误判为嵌套会话的环境变量
// 工具环境里还设了 NO_COLOR，不去掉的话子进程不输出任何颜色
const env = { ...process.env };
for (const k of Object.keys(env)) {
  if (k === 'CLAUDE_CODE_GIT_BASH_PATH') continue;
  if (/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_PID$|CLAUDE_AGENT_|ORCA_|NO_COLOR$|FORCE_COLOR$|COLUMNS$|LINES$|TERM_PROGRAM)/.test(k)) delete env[k];
}
env.COLORTERM = 'truecolor';
env.WT_SESSION = '00000000-0000-4000-8000-000000000000'; // 让程序按 Windows Terminal 处理

const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 2000 });
const child = pty.spawn(exe, extra, { name: 'xterm-256color', cols, rows, cwd, env });
let raw = '';
child.onData((d) => { raw += d; term.write(d); });
term.onData((d) => child.write(d)); // 终端应答（光标位置、设备属性查询）
let exited = false;
child.onExit(() => { exited = true; });

const PALETTE16 = ['#0c0c0c', '#c50f1f', '#13a10e', '#c19c00', '#0037da', '#881798', '#3a96dd', '#cccccc',
  '#767676', '#e74856', '#16c60c', '#f9f1a5', '#3b78ff', '#b4009e', '#61d6d6', '#f2f2f2'];
function color(cell, fg) {
  const isRGB = fg ? cell.isFgRGB() : cell.isBgRGB();
  const isPal = fg ? cell.isFgPalette() : cell.isBgPalette();
  const v = fg ? cell.getFgColor() : cell.getBgColor();
  if (isRGB) return '#' + v.toString(16).padStart(6, '0');
  if (isPal) {
    if (v < 16) return 'ansi' + v;
    if (v >= 232) { const g = 8 + (v - 232) * 10; return '#' + [g, g, g].map((x) => x.toString(16).padStart(2, '0')).join(''); }
    const n = v - 16; const c = [Math.floor(n / 36), Math.floor(n / 6) % 6, n % 6].map((x) => (x ? 55 + x * 40 : 0));
    return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  return null;
}
function snapshot() {
  const buf = term.buffer.active;
  const lines = [];
  const text = [];
  const base = buf.baseY;
  for (let y = 0; y < rows; y++) {
    const line = buf.getLine(base + y);
    const runs = [];
    let cur = null;
    let plain = '';
    for (let x = 0; line && x < cols; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const ch = cell.getChars() || ' ';
      plain += ch;
      const st = {
        fg: color(cell, true), bg: color(cell, false),
        b: cell.isBold() ? 1 : 0, d: cell.isDim() ? 1 : 0, i: cell.isItalic() ? 1 : 0,
        u: cell.isUnderline() ? 1 : 0, inv: cell.isInverse() ? 1 : 0,
      };
      const key = JSON.stringify(st);
      if (cur && cur.key === key) cur.t += ch;
      else { cur = { key, t: ch, ...st }; runs.push(cur); }
    }
    for (const r of runs) { delete r.key; for (const k of ['fg', 'bg', 'b', 'd', 'i', 'u', 'inv']) if (!r[k]) delete r[k]; }
    // 去掉行尾没有底色的空白
    while (runs.length && !runs[runs.length - 1].bg && !runs[runs.length - 1].inv && !runs[runs.length - 1].t.trim()) runs.pop();
    lines.push(runs);
    text.push(plain.replace(/\s+$/, ''));
  }
  return { cursor: { x: buf.cursorX, y: buf.cursorY }, lines, text };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => new Promise((r) => term.write('', r));
const t0 = Date.now();
const result = { name, cols, rows, args: extra, palette16: PALETTE16, shots: [] };
let sent = false;
for (const at of shots) {
  while (Date.now() - t0 < at) {
    if (send && !sent && Date.now() - t0 >= sendAt) {
      sent = true;
      for (const ch of send) { child.write(ch); await sleep(40); }
      await sleep(600);
      result.shots.push({ at: Date.now() - t0, note: '输入完成、回车之前', ...(await flush(), snapshot()) });
      child.write('\r');
    }
    await sleep(50);
  }
  await flush();
  result.shots.push({ at, ...snapshot() });
}
// 退出：两次 Ctrl+C，仍未退出则结束进程
if (!exited) { child.write('\x03'); await sleep(400); child.write('\x03'); await sleep(1500); }
if (!exited) { try { child.kill(); } catch {} }

fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(result));
fs.writeFileSync(path.join(outDir, `${name}.raw.txt`), raw);
const txt = result.shots.map((s) => `===== ${s.at} ms ${s.note || ''} 光标 ${s.cursor.x},${s.cursor.y}\n` + s.text.join('\n')).join('\n\n');
fs.writeFileSync(path.join(outDir, `${name}.txt`), txt);
console.log(`已保存 ${result.shots.length} 个画面到 ${outDir}\\${name}.json 和 .txt`);
process.exit(0);
