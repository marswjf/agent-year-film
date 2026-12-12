// 把技能里的短片框架复制成一个新工程。
//   node scaffold.mjs <新工程目录>
// 目标目录已有内容时不覆盖，直接报错退出。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '..', 'engine');
const target = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!target) { console.error('用法：node scaffold.mjs <新工程目录>'); process.exit(1); }
if (!fs.existsSync(path.join(src, 'year.html'))) { console.error(`找不到框架：${src}`); process.exit(1); }
if (fs.existsSync(target) && fs.readdirSync(target).length) { console.error(`目录已有内容，没有复制：${target}`); process.exit(1); }

fs.cpSync(src, target, { recursive: true });
let n = 0;
const count = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? count(path.join(d, e.name)) : n++; };
count(target);
console.log(`已复制 ${n} 个文件 → ${target}`);
console.log('下一步：');
console.log(`  cd "${target}"`);
console.log('  node tools/setup.mjs      # 装依赖，检查 ffmpeg、浏览器、Python');
console.log('  node tools/serve.mjs      # 预览示例 http://127.0.0.1:5180/year.html');
