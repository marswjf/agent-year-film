// 工程的几处位置：工程根目录、构建目录（依赖、定格图、成片）、Python。
// 默认构建目录是工程下的 .build；要放到别处（例如不参与同步的盘）时，在工程根目录写 film.config.json：
//   { "build": "E:\\film-build\\my-film", "python": "~/miniconda3/bin/python" }
// 也可以设环境变量 BUILD_ROOT（构建目录为 BUILD_ROOT/<工程目录名>）和 PYTHON。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfgFile = path.join(ROOT, 'film.config.json');
export const CONFIG = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const expand = (p) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
export const BUILD = CONFIG.build ? path.resolve(ROOT, expand(CONFIG.build))
  : process.env.BUILD_ROOT ? path.join(process.env.BUILD_ROOT, path.basename(ROOT)) : path.join(ROOT, '.build');
export const PYTHON = CONFIG.python ? expand(CONFIG.python) : process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
