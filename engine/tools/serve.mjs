// 实时预览：node tools/serve.mjs [端口]，然后用浏览器打开显示的地址。
import { startServer } from './server.mjs';

const server = await startServer(new Map(), +(process.argv[2] || 5180));
console.log(`预览地址：http://127.0.0.1:${server.address().port}/year.html  （空格播放，左右键跳转；加 ?t=3.2 定格在某一时刻）`);
