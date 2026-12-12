"""Antigravity 命令行版适配器。

~/.gemini/antigravity-cli 与桌面版 ~/.gemini/antigravity 的数据结构相同（摘要库、brain 工件、会话库），
直接复用桌面版的解析。同一个会话标识已在桌面版出现时不重复输出。
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402
from adapters import antigravity as ag  # noqa: E402

NAME = "antigravity-cli"
LABEL = yc.LABELS[NAME]


def roots(ctx: yc.Context) -> list[Path]:
    return ctx.roots(NAME, [Path.home() / ".gemini" / "antigravity-cli"])


def probe(ctx: yc.Context) -> dict[str, Any]:
    results = [ag.probe_root(r) for r in roots(ctx)]
    locations = [loc for r in results for loc in r["locations"]]
    return {"locations": locations, "files": sum(r["files"] for r in results),
            "bytes": sum(r["bytes"] for r in results),
            "reason": None if locations else "；".join(r["reason"] for r in results if r["reason"]) or "没有默认位置"}


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    skip: set[str] = set()
    for desktop in ag.roots(ctx):
        if desktop.is_dir():
            skip |= ag.known_ids(desktop, ctx, "antigravity")
    for root in roots(ctx):
        if root.is_dir():
            yield from ag.scan_root(ctx, NAME, root, light, skip)
