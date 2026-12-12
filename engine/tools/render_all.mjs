// 整片导出：画面分段并行导出后无损拼接，合成声音，再封装成一个文件。
//   node tools/render_all.mjs --parts 6          全部重做
//   node tools/render_all.mjs --skip-video       只重做声音并重新封装
// 成片在构建目录的 out/year.mp4，另存一份体积小的 year_share.mp4 便于手机上看。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, BUILD, PYTHON } from './paths.mjs';

const args = {};
process.argv.slice(2).forEach((a, i, arr) => { if (a.startsWith('--')) args[a.slice(2)] = arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true; });
const parts = Math.max(1, +(args.parts ?? 4));
const V = args.layout === 'portrait', TAG = V ? 'year_v' : 'year', LAY = V ? ['--layout', 'portrait'] : []; // --layout portrait：竖版 1080×1920，成片名是 year_v.mp4
const OUT = path.join(BUILD, 'out'), WORK = path.join(BUILD, 'work');
const sh = (cmd, a, log) => new Promise((res, rej) => {
  const stdio = log ? ['ignore', fs.openSync(log + '.log', 'w'), fs.openSync(log + '.err.log', 'w')] : 'inherit';
  spawn(cmd, a, { cwd: ROOT, stdio }).on('error', rej).on('close', (c) => (c === 0 ? res() : rej(new Error(`${cmd} ${a.slice(0, 3).join(' ')} 失败（退出码 ${c}）${log ? '，见 ' + log + '.err.log' : ''}`))));
});
const node = process.execPath, t0 = Date.now();

await sh(node, ['tools/render_year.mjs', '--keys', ...LAY]);
await sh(PYTHON, ['-X', 'utf8', 'tools/build_year_audio.py']);
if (!args['skip-video']) {
  const frames = Math.round(JSON.parse(fs.readFileSync(path.join(WORK, 'year_keys.json'), 'utf8')).marks.duration * 30);
  const step = Math.ceil(frames / parts), names = [];
  console.log(`画面 ${frames} 帧，分 ${parts} 段并行导出……`);
  const completed = await Promise.allSettled(Array.from({ length: parts }, (_, i) => {
    const name = `${TAG}_part${String(i).padStart(2, '0')}`; names.push(name);
    return sh(node, ['tools/render_year.mjs', '--from', String(i * step), '--to', String(Math.min(frames, (i + 1) * step)), '--name', name, ...LAY], path.join(WORK, name));
  }));
  for (const part of completed) if (part.status === 'rejected') throw part.reason;
  const list = path.join(WORK, `${TAG}_concat.txt`);
  fs.writeFileSync(list, names.map((n) => `file '${path.join(OUT, n + '.mp4').replaceAll('\\', '/')}'`).join('\n'));
  await sh('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', path.join(OUT, `${TAG}_video.mp4`)]);
  for (const n of names) fs.rmSync(path.join(OUT, n + '.mp4'), { force: true });
}
await sh('ffmpeg', ['-v', 'error', '-y', '-i', path.join(OUT, `${TAG}_video.mp4`), '-i', path.join(OUT, 'year_audio.wav'), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', path.join(OUT, `${TAG}.mp4`)]);
await sh('ffmpeg', ['-v', 'error', '-y', '-i', path.join(OUT, `${TAG}.mp4`), '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', path.join(OUT, `${TAG}_share.mp4`)]);
for (const f of [`${TAG}.mp4`, `${TAG}_share.mp4`]) console.log(`${path.join(OUT, f)}  ${(fs.statSync(path.join(OUT, f)).size / 1048576).toFixed(1)} MB`);
console.log(`用时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟`);
