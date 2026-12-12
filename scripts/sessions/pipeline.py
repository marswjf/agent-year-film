"""盘点与抽取共用的扫描流程：加载适配器、按来源与日期过滤、累计盘点统计、生成 inventory.json。"""
from __future__ import annotations

import datetime as dt
import importlib
import platform
import sys
import time
import traceback
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parent))
import yfcommon as yc  # noqa: E402

MODULES = {
    "claude-code": "claude", "codex": "codex", "kiro": "kiro", "antigravity": "antigravity",
    "antigravity-cli": "antigravity_cli", "cursor": "cursor", "trae": "trae",
}


def adapter(tool: str):
    return importlib.import_module("adapters." + MODULES[tool])


SHORT_LEVEL = {"full": "完整", "prompts_only": "仅输入", "summary": "仅摘要", "none": "无正文"}


class ToolStats:
    def __init__(self, tool: str) -> None:
        self.tool = tool
        self.sessions = 0           # 过滤后的会话数
        self.total = 0              # 过滤前的会话数
        self.no_time = 0
        self.first: dt.datetime | None = None
        self.last: dt.datetime | None = None
        self.levels: dict[str, int] = {}
        self.by_month: dict[str, int] = {}
        self.error: str | None = None
        self.elapsed = 0.0

    def add(self, s: yc.Session, kept: bool) -> None:
        self.total += 1
        if not s.start:
            self.no_time += 1
            return
        if not kept:
            return
        self.sessions += 1
        self.levels[s.content] = self.levels.get(s.content, 0) + 1
        month = s.start.strftime("%Y-%m")
        self.by_month[month] = self.by_month.get(month, 0) + 1
        if self.first is None or s.start < self.first:
            self.first = s.start
        if self.last is None or (s.end or s.start) > self.last:
            self.last = s.end or s.start


def scan(ctx: yc.Context, tools: list[str], light: bool, since: str | None, until: str | None,
         stats: dict[str, ToolStats], progress: bool = False) -> Iterator[yc.Session]:
    """逐个来源扫描；单个来源失败不影响其它来源，错误记入统计。"""
    for tool in tools:
        st = stats.setdefault(tool, ToolStats(tool))
        t0 = time.time()
        try:
            module = adapter(tool)
            for s in module.iter_sessions(ctx, light):
                kept = yc.in_range(s, since, until)
                st.add(s, kept)
                if kept:
                    yield s
        except Exception as exc:       # 单个来源的格式变化不应拖垮整个流程
            st.error = f"{type(exc).__name__}: {exc}"
            traceback.print_exc(file=sys.stderr)
        st.elapsed = time.time() - t0
        if progress:
            print(f"  {yc.LABELS[tool]}：{st.sessions} 个会话，用时 {st.elapsed:.0f} 秒", file=sys.stderr, flush=True)


def best_level(levels: dict[str, int]) -> str | None:
    """该来源能提供的最完整的正文等级（full 优先）；各等级的数量见 content_levels。"""
    for level in yc.CONTENT_LEVELS:
        if levels.get(level):
            return level
    return None


def build_inventory(ctx: yc.Context, tools: list[str], stats: dict[str, ToolStats], light: bool,
                    since: str | None, until: str | None) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for tool in tools:
        probe = adapter(tool).probe(ctx)
        st = stats.get(tool) or ToolStats(tool)
        found = bool(probe["locations"])
        reason = probe.get("reason")
        if found and st.sessions == 0 and not st.error:
            reason = reason or ("位置存在，但在所选日期范围内没有会话" if (since or until)
                                else "位置存在，但没有读到会话")
        if not found and not reason:
            reason = "没有找到数据位置"
        notes = list(ctx.notes.get(tool, []))
        if st.no_time:
            notes.append(f"{st.no_time} 个会话没有任何时间信息，无法放上时间线，已排除")
        out[tool] = {
            "label": yc.LABELS[tool],
            "found": found,
            "locations": probe["locations"],
            "files": probe.get("files", 0),
            "size_bytes": probe.get("bytes", 0),
            "size_text": yc.fmt_bytes(probe.get("bytes", 0)),
            "sessions": st.sessions,
            "first": yc.iso(st.first),
            "last": yc.iso(st.last),
            "content_level": best_level(st.levels),
            "content_levels": dict(sorted(st.levels.items(), key=lambda kv: yc.CONTENT_LEVELS.index(kv[0]))),
            "by_month": dict(sorted(st.by_month.items())),
            "reason_not_found": None if (found and st.sessions) else reason,
            "error": st.error,
            "notes": notes,
        }
    return {
        "generated_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "mode": "light（只读首尾时间，会话数为粗略值）" if light else "full（逐条解析）",
        "platform": f"{yc.platform_name()} / {platform.python_version()}",
        "timezone": yc.tz_label(),
        "range": {"since": since, "until": until},
        "tools": out,
    }


def print_table(inv: dict[str, Any]) -> None:
    rows = [("来源", "会话数", "起始", "截止", "体积", "正文等级", "说明")]
    for tool, info in inv["tools"].items():
        level = "、".join(f"{SHORT_LEVEL[k]} {v}" for k, v in info["content_levels"].items()) or "-"
        if info["found"] and info["sessions"]:
            note = "；".join(info["notes"])[:60] if info["notes"] else ""
            rows.append((info["label"], str(info["sessions"]), (info["first"] or "-")[:10], (info["last"] or "-")[:10],
                         info["size_text"], level, note))
        else:
            rows.append((info["label"], "0", "-", "-", info["size_text"] if info["found"] else "-", "-",
                         (info["error"] or info["reason_not_found"] or "")[:70]))
    widths = [max(_width(r[i]) for r in rows) for i in range(len(rows[0]))]
    for n, r in enumerate(rows):
        print("  ".join(_pad(c, widths[i]) for i, c in enumerate(r)).rstrip())
        if n == 0:
            print("  ".join("-" * w for w in widths))


def _width(text: str) -> int:
    return sum(2 if ord(ch) > 0x2E80 else 1 for ch in text)


def _pad(text: str, width: int) -> str:
    return text + " " * (width - _width(text))
