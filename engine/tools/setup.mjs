// 装依赖并检查环境。可重复运行。
//   node tools/setup.mjs
// 依赖装在构建目录（见 tools/paths.mjs），不放进工程目录。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, BUILD, PYTHON } from './paths.mjs';

const run = (cmd, args, opt = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opt });
for (const d of ['', 'out', 'work']) fs.mkdirSync(path.join(BUILD, d), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(BUILD, 'package.json'));
const lock = path.join(ROOT, 'package-lock.json');
if (fs.existsSync(lock)) fs.copyFileSync(lock, path.join(BUILD, 'package-lock.json'));
console.log(`构建目录：${BUILD}`);
const npm = spawnSync('npm install --no-audit --no-fund', { cwd: BUILD, stdio: 'inherit', shell: true }); // Windows 上 npm 是 .cmd，要经 shell
if (npm.status !== 0) { console.error('npm install 失败'); process.exit(1); }
if (fs.existsSync(path.join(BUILD, 'package-lock.json'))) fs.copyFileSync(path.join(BUILD, 'package-lock.json'), lock); // 锁文件回写，换电脑装到同一版本

let ok = true;
const check = (name, pass, hint) => { console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : '　' + hint}`); if (!pass) ok = false; };
check('ffmpeg', run('ffmpeg', ['-version']).status === 0, '导出需要 ffmpeg，装好并加进 PATH');
const py = run(PYTHON, ['-c', 'import numpy, scipy, PIL, matplotlib; print("ok")']);
check(`Python（${PYTHON}）含 numpy、scipy、pillow、matplotlib`, py.status === 0, '分析音乐、合成声音、拼联系表需要：pip install numpy scipy pillow matplotlib；解释器不在 PATH 时在 film.config.json 写 "python"');
try {
  const { launchBrowser } = await import('./browser.mjs');
  const b = await launchBrowser();
  await b.close();
  check('本机浏览器（Chrome 或 Edge）', true);
} catch (e) { check('本机浏览器（Chrome 或 Edge）', false, '导出用本机的 Chrome 或 Edge 无头运行：' + String(e.message).split('\n')[0]); }
console.log(ok ? '环境就绪。预览：node tools/serve.mjs' : '有缺项，补齐后重新运行。');
process.exit(ok ? 0 : 1);
