#!/usr/bin/env python3
"""抽取：读取各工具的会话，清洗成只剩人机对话的正文，写 index.jsonl 与 corpus/。

保留用户的全部输入和每轮助手的最后一段文字回复；去掉工具调用与结果、思考过程、系统提示、
技能预载、命令回显。长代码块换成占位符，超长粘贴只留首尾。只读：不修改任何会话文件或客户端数据库。

产物（都在 --work 目录里）：
  index.jsonl             每个会话一行
  corpus/<来源>/<会话标识>.md   清洗后的正文
  inventory.json          各来源的发现情况（同时刷新）

同一个工作目录重复运行时，所选来源的索引行整体替换，其它来源的行保留。

    python extract.py                                  # 全部来源、全部日期
    python extract.py --since 2026-01-01 --until 2026-12-31
    python extract.py --tools claude,codex --work ./work
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import yfcommon as yc  # noqa: E402
import pipeline  # noqa: E402
import textutil  # noqa: E402


def index_row(s: yc.Session, res: textutil.CleanResult, corpus_rel: str | None) -> dict:
    n_user = res.n_user or (s.n_user_hint or 0)
    input_days = dict(res.input_days)
    if not input_days:
        times = [yc.to_local(t) for t in s.extra.get("input_times") or []]
        for moment in filter(None, times):
            day = moment.date().isoformat()
            input_days[day] = input_days.get(day, 0) + 1
    unreliable = bool(s.extra.get("time_unreliable"))
    if unreliable:
        input_days = {}
    row = {
        "tool": s.tool,
        "id": s.id,
        "key": s.key,
        "cwd": s.cwd,
        "project": yc.project_of(s.cwd),
        "start": yc.iso(s.start),
        "end": yc.iso(s.end),
        "n_user": n_user,
        "clean_chars": len(res.text),
        "title": s.title,
        "first_prompt": res.first_prompt or None,
        "tokens": s.tokens,
        "content": s.content,
        "input_days": dict(sorted(input_days.items())),
        "corpus": corpus_rel,
        "ref": s.refs[0] if s.refs else None,
    }
    if unreliable:
        row["time_unreliable"] = True
    if s.extra.get("note"):
        row["note"] = s.extra["note"]
    if s.extra.get("executions"):
        row["executions"] = s.extra["executions"]
    if s.models:
        row["models"] = dict(sorted(s.models.items(), key=lambda kv: -kv[1])[:3])
    return row


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    yc.add_common_args(ap)
    yc.add_source_args(ap)
    ap.add_argument("--ai-limit", type=int, default=textutil.AI_REPLY_LIMIT,
                    help=f"每轮助手回复保留的字数上限（默认 {textutil.AI_REPLY_LIMIT}）")
    ap.add_argument("--user-long", type=int, default=textutil.USER_LONG,
                    help=f"用户单条输入超过此字数时只留首尾（默认 {textutil.USER_LONG}）")
    args = ap.parse_args()

    yc.set_tz(args.tz)
    since, until = yc.parse_day(args.since), yc.parse_day(args.until)
    tools = yc.parse_tools(args.tools)
    work = Path(args.work).expanduser().resolve()
    ctx = yc.Context(work, yc.parse_path_overrides(args.path))
    corpus_root = work / "corpus"

    print(f"平台：{yc.platform_name()}；时区：{yc.tz_label()}；工作目录：{work}", file=sys.stderr)
    stats: dict[str, pipeline.ToolStats] = {}
    rows: list[dict] = []
    for s in pipeline.scan(ctx, tools, False, since, until, stats, progress=True):
        res = textutil.format_turns(s.turns, args.ai_limit, args.user_long)
        rel = None
        if res.text.strip():
            rel = f"corpus/{s.tool}/{s.id}.md"
            yc.write_text(work / rel, res.text + "\n")
        s.turns = []        # 释放内存
        rows.append(index_row(s, res, rel))

    stale = 0       # 清掉所选来源里这次没再产出的旧正文（例如已被去重的会话），保持 corpus 与索引一致
    for tool in tools:
        keep = {Path(r["corpus"]).name for r in rows if r["tool"] == tool and r["corpus"]}
        folder = corpus_root / tool
        if folder.is_dir():
            for f in folder.glob("*.md"):
                if f.name not in keep:
                    f.unlink()
                    stale += 1
    old = [r for r in yc.load_jsonl(work / "index.jsonl") if r.get("tool") not in tools]
    merged = old + rows
    merged.sort(key=lambda r: (r.get("start") or "", r["key"]))
    n = yc.write_jsonl(work / "index.jsonl", merged)
    inv = pipeline.build_inventory(ctx, tools, stats, False, since, until)
    if old:     # 保留这次没扫描的来源的盘点信息
        try:
            import json
            previous = json.loads((work / "inventory.json").read_text(encoding="utf-8")).get("tools", {})
            for tool, info in previous.items():
                inv["tools"].setdefault(tool, info)
        except (OSError, ValueError):
            pass
    yc.write_json(work / "inventory.json", inv)

    print()
    pipeline.print_table(inv)
    with_text = sum(1 for r in rows if r["corpus"])
    chars = sum(r["clean_chars"] for r in rows)
    print(f"\n本次 {len(rows)} 个会话，其中 {with_text} 个有正文，清洗后共 {chars:,} 字；"
          f"index.jsonl 现有 {n} 行" + (f"；清理旧正文 {stale} 个" if stale else ""))
    print(f"索引：{work / 'index.jsonl'}\n正文：{corpus_root}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
