#!/usr/bin/env python3
"""本地假接口：用来离线验证 digest.py 的请求、缓存、续跑和脱敏，不调用任何真实模型，不需要密钥。

    python fake_api.py --port 8765                      # 终端 1
    YEAR_FILM_BASE_URL=http://127.0.0.1:8765/v1 YEAR_FILM_API_KEY=test YEAR_FILM_MODEL=fake \\
        python digest.py --pilot 10 --yes               # 终端 2

它按请求里的会话元数据返回固定格式的 JSON：doing 取该会话第一条用户输入的开头，
每 4 个会话给 1 个带「突破」。可选参数用来演练失败路径：
    --fail-first N     前 N 次请求返回 429
    --drop-unit        合并请求里漏掉最后一个会话（验证自动单独补发）
    --bad-json-first N 前 N 次请求返回非 JSON 内容
    --always-status N  所有请求都返回状态码 N（如 401，验证立即中止）
请求结束时会统计收到的内容里还剩多少密钥样式的字符串（应为 0），用于核对脱敏。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import textutil  # noqa: E402
import yfcommon as yc  # noqa: E402

STATE = {"requests": 0, "units": 0, "leaks": 0, "leak_rules": {}, "args": None}
LOCK = threading.Lock()
UNIT = re.compile(r"===== 会话 (\S+) =====\n【会话元数据】\n(.*?)\n\n【对话记录】\n(.*?)(?=\n\n===== 会话 |\Z)", re.S)


def fake_result(meta: str, body: str, n: int) -> dict:
    m = re.search(r"工作目录末级：(.*)", meta)
    project = (m.group(1).strip() if m else "").replace("（目录没有项目含义或未知）", "")
    first = re.search(r"【用户[^】]*】\n(.*)", body)
    text = (first.group(1) if first else body[:40]).strip()
    return {
        "doing": f"测试摘要：{text[:24]}",
        "project": project,
        "domain": ["工作", "生活", "学习", "其它"][n % 4],
        "result": ["完成", "部分完成", "不明"][n % 3],
        "breakthrough": f"测试突破：{text[:16]}" if n % 4 == 0 else "",
        "quote": text[:30],
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a) -> None:      # 不打印默认的访问日志
        pass

    def do_GET(self) -> None:           # GET /stats：随时查看统计，不必结束进程
        data = json.dumps({k: STATE[k] for k in ("requests", "units", "leaks", "leak_rules")}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:
        args = STATE["args"]
        length = int(self.headers.get("Content-Length") or 0)
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        text = "\n".join(m["content"] for m in payload["messages"])
        with LOCK:
            STATE["requests"] += 1
            n = STATE["requests"]
            found = textutil.redact(text)[1]
            STATE["leaks"] += sum(found.values())
            for rule, count in found.items():
                STATE["leak_rules"][rule] = STATE["leak_rules"].get(rule, 0) + count
        if args.always_status:
            self.send_response(args.always_status)
            self.end_headers()
            self.wfile.write(b'{"error":"fake error"}')
            return
        if n <= args.fail_first:
            self.send_response(429)
            self.send_header("Retry-After", "0")
            self.end_headers()
            self.wfile.write(b'{"error":"rate limited (fake)"}')
            return
        if n <= args.fail_first + args.bad_json_first:
            reply = "这不是 JSON"
        else:
            user = payload["messages"][-1]["content"] if payload["messages"][-1]["role"] == "user" else text
            units = UNIT.findall(text)
            if units and "results" in text:
                results = []
                for i, (label, meta, body) in enumerate(units):
                    results.append({"unit": label, **fake_result(meta, body, i)})
                if args.drop_unit and len(results) > 1:
                    results.pop()
                with LOCK:
                    STATE["units"] += len(results)
                reply = json.dumps({"results": results}, ensure_ascii=False)
            else:
                meta = re.search(r"【会话元数据】\n(.*?)\n\n", text, re.S)
                body = text.split("【对话记录", 1)[-1]
                with LOCK:
                    STATE["units"] += 1
                reply = json.dumps(fake_result(meta.group(1) if meta else "", body, n), ensure_ascii=False)
        data = json.dumps({"choices": [{"message": {"role": "assistant", "content": reply}}],
                           "usage": {"prompt_tokens": len(text) // 2, "completion_tokens": len(reply) // 2}},
                          ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--fail-first", type=int, default=0)
    ap.add_argument("--drop-unit", action="store_true")
    ap.add_argument("--bad-json-first", type=int, default=0)
    ap.add_argument("--always-status", type=int, default=0, help="所有请求都返回这个 HTTP 状态码（如 401）")
    args = ap.parse_args()
    STATE["args"] = args
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"假接口已启动：http://127.0.0.1:{args.port}/v1 （Ctrl+C 结束）", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        print(f"收到请求 {STATE['requests']} 次；返回会话摘要 {STATE['units']} 条；"
              f"请求内容里残留的密钥样式字符串 {STATE['leaks']} 处")
    return 0


if __name__ == "__main__":
    sys.exit(main())
