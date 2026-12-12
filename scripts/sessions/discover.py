#!/usr/bin/env python3
"""盘点：找出本机有哪些 AI 编码工具的会话记录，写 inventory.json 并打印一张表。

只读文件头尾取时间范围（不解析正文），所以很快；会话数是粗略值，以 extract.py 的结果为准。
加 --full 则逐条解析，数字与 extract.py 一致，但大目录会慢几分钟。

    python discover.py                          # 全部来源，工作目录 ./year-work
    python discover.py --work ./work --tools claude,codex
    python discover.py --path claude=/backup/.claude   # 数据不在默认位置时指定
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import yfcommon as yc  # noqa: E402
import pipeline  # noqa: E402


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    yc.add_common_args(ap)
    yc.add_source_args(ap)
    ap.add_argument("--full", action="store_true", help="逐条解析会话（慢，数字与 extract.py 一致）")
    args = ap.parse_args()

    yc.set_tz(args.tz)
    since, until = yc.parse_day(args.since), yc.parse_day(args.until)
    tools = yc.parse_tools(args.tools)
    work = Path(args.work).expanduser().resolve()
    ctx = yc.Context(work, yc.parse_path_overrides(args.path))

    print(f"平台：{yc.platform_name()}；时区：{yc.tz_label()}；工作目录：{work}", file=sys.stderr)
    stats: dict[str, pipeline.ToolStats] = {}
    for _ in pipeline.scan(ctx, tools, not args.full, since, until, stats, progress=True):
        pass
    inv = pipeline.build_inventory(ctx, tools, stats, not args.full, since, until)
    yc.write_json(work / "inventory.json", inv)
    print()
    pipeline.print_table(inv)
    print(f"\n已写入 {work / 'inventory.json'}（{inv['mode']}）")
    missing = [i["label"] for i in inv["tools"].values() if not i["found"]]
    if missing:
        print("未找到：" + "、".join(missing) + "。如果装在非默认位置，用 --path 工具=目录 指定。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
