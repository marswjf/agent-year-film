// 本地静态服务：/ → 项目目录；/vendor/ → 构建目录的 node_modules；/build/ → 构建目录；
// POST /frame?w=<id> → 交给对应的帧接收函数（导出时用）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, BUILD } from './paths.mjs';

export { ROOT };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.png': 'image/png', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.css': 'text/css' };

export function frameReceiver(from, to, size, write) {
  let next = from, pending = Promise.resolve();
  const accept = (buf, frame) => {
    if (!Number.isInteger(frame) || frame < from || frame > next || frame >= to || buf.length !== size)
      throw new Error('画面顺序或长度不正确，收到 ' + frame + '，预期 ' + next);
    if (frame < next) return pending; // 收到回执前重传时，等待同一帧写完
    next++;
    pending = pending.then(() => write(buf));
    return pending;
  };
  const verify = () => { if (next !== to) throw new Error('分段未收齐，结束于 ' + next + '，预期 ' + to); };
  return { accept, verify };
}

export function startServer(sinks = new Map(), port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/frame') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        try { await sinks.get(url.searchParams.get('w'))(Buffer.concat(chunks), Number(req.headers['x-frame'])); res.end('ok'); }
        catch (e) { res.statusCode = 500; res.end(String(e)); }
      });
      return;
    }
    let p = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    let base = ROOT;
    if (p.startsWith('/vendor/')) { base = path.join(BUILD, 'node_modules'); p = p.slice('/vendor'.length); }
    else if (p.startsWith('/build/')) { base = BUILD; p = p.slice('/build'.length); }
    const file = path.join(base, p);
    if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}
