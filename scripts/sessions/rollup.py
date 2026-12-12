#!/usr/bin/env python3
"""汇总：从 index.jsonl 与 digests.jsonl 生成 days.jsonl（逐日）和 timeline.md（可读时间线与候选关键事件）。

没有 digests.jsonl（或只摘要了一部分）时照常运行：缺摘要的日子只有统计数字和首条输入。
会话跨天时，用户输入按各自发生的日期计入当天，Token 按各天输入条数的比例分摊，
会话数按「当天有输入的会话」计。

产物：
  days.jsonl        每天一行：日期、会话数、输入条数、Token、各工具会话数、各项目占比、
                    当天各会话摘要里的「在做什么」「突破」
  timeline.md       按月分节、每天一两行；末尾是候选关键事件（立项、上线或突破、高峰、换工具）
  candidates.json   候选关键事件的机器可读版

    python rollup.py --work ./year-work
    python rollup.py --since 2026-01-01 --until 2026-12-31 --top-projects 20
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import yfcommon as yc  # noqa: E402

WEEKDAYS = "一二三四五六日"
UNASSIGNED = "未归属"


def human_tokens(n: int) -> str:
    if n >= 10 ** 8:
        return f"{n / 10 ** 8:.1f} 亿"
    if n >= 10 ** 4:
        return f"{n / 10 ** 4:.0f} 万"
    return str(n)


def project_name(row: dict[str, Any], dg: dict[str, Any] | None) -> str:
    """目录末级有项目含义时用它（稳定、可重复）；目录没有含义时用摘要里模型起的名字。"""
    return row.get("project") or (dg or {}).get("project") or UNASSIGNED


def clip(text: str, n: int) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= n else text[:n - 1] + "…"


def build_days(rows: list[dict[str, Any]], digests: dict[str, dict[str, Any]], since: str | None,
               until: str | None) -> dict[str, dict[str, Any]]:
    days: dict[str, dict[str, Any]] = {}

    def day_of(d: str) -> dict[str, Any]:
        return days.setdefault(d, {
            "date": d, "sessions": set(), "inputs": 0, "tokens": 0.0, "tools": collections.Counter(),
            "projects": collections.Counter(), "project_sessions": collections.Counter(),
            "items": [],        # (权重, 会话键, 项目, 摘要, 首条输入)
        })

    for r in rows:
        if not r.get("start"):
            continue
        dg = digests.get(r["key"])
        proj = project_name(r, dg)
        spread = {d: n for d, n in (r.get("input_days") or {}).items() if n}
        if not spread:
            spread = {r["start"][:10]: 0}
        total = sum(spread.values())
        main_day = max(spread.items(), key=lambda kv: (kv[1], -int(kv[0].replace("-", ""))))[0]
        for d, n in spread.items():
            if (since and d < since) or (until and d > until):
                continue
            entry = day_of(d)
            entry["sessions"].add(r["key"])
            entry["tools"][r["tool"]] += 1
            entry["inputs"] += n
            entry["projects"][proj] += n
            entry["project_sessions"][proj] += 1
            if r.get("tokens"):
                entry["tokens"] += r["tokens"] * (n / total if total else 1.0)
            if d == main_day:
                entry["items"].append((r.get("n_user") or 0, r["key"], proj, dg, r.get("first_prompt")))
    return days


def day_row(entry: dict[str, Any]) -> dict[str, Any]:
    use = entry["projects"] if entry["inputs"] else entry["project_sessions"]
    total = sum(use.values()) or 1
    ranked = use.most_common()
    projects = [{"name": k, "share": round(v / total, 3)} for k, v in ranked[:8]]
    if len(ranked) > 8:
        projects.append({"name": "其它", "share": round(sum(v for _, v in ranked[8:]) / total, 3)})
    items = sorted(entry["items"], key=lambda x: -x[0])
    doing = [{"project": it[2], "text": it[3]["doing"], "key": it[1]} for it in items if it[3] and it[3].get("doing")]
    breaks = [{"project": it[2], "text": it[3]["breakthrough"], "key": it[1]}
              for it in items if it[3] and it[3].get("breakthrough")]
    quotes = [it[3]["quote"] for it in items if it[3] and it[3].get("quote")][:2]
    domains = collections.Counter(it[3]["domain"] for it in items if it[3] and it[3].get("domain"))
    d = dt.date.fromisoformat(entry["date"])
    return {
        "date": entry["date"], "weekday": "周" + WEEKDAYS[d.weekday()],
        "sessions": len(entry["sessions"]), "inputs": entry["inputs"], "tokens": int(round(entry["tokens"])),
        "tools": dict(entry["tools"]), "projects": projects, "domains": dict(domains),
        "doing": doing, "breakthroughs": breaks, "quotes": quotes,
        "first_prompt": next((it[4] for it in items if it[4]), None),
        "digested": sum(1 for it in items if it[3]),
    }


# ---------------------------------------------------------------- 候选关键事件

def candidates(rows: list[dict[str, Any]], digests: dict[str, dict[str, Any]], day_rows: list[dict[str, Any]],
               top_projects: int, min_inputs: int, max_breaks: int, peak_n: int) -> dict[str, list[dict[str, Any]]]:
    # 立项：项目首次出现
    first: dict[str, dict[str, Any]] = {}
    for r in sorted((r for r in rows if r.get("start")), key=lambda r: r["start"]):
        proj = project_name(r, digests.get(r["key"]))
        if proj == UNASSIGNED:
            continue
        p = first.setdefault(proj, {"project": proj, "date": r["start"][:10], "inputs": 0, "sessions": 0,
                                    "days": set(), "key": r["key"], "tool": r["tool"]})
        p["inputs"] += r.get("n_user") or 0
        p["sessions"] += 1
        p["days"].update((r.get("input_days") or {r["start"][:10]: 1}).keys())
    chosen = [p for p in first.values() if p["inputs"] >= min_inputs]
    chosen = sorted(chosen, key=lambda p: -p["inputs"])[:top_projects]
    starts = []
    for p in sorted(chosen, key=lambda p: (p["date"], -p["inputs"])):
        dg = digests.get(p["key"]) or {}
        starts.append({"date": p["date"], "project": p["project"], "inputs": p["inputs"], "sessions": p["sessions"],
                       "active_days": len(p["days"]), "first_tool": p["tool"],
                       "first_doing": dg.get("doing") or None, "session": p["key"]})
    # 上线或突破
    row_by_key = {r["key"]: r for r in rows}
    breaks = []
    for key, dg in digests.items():
        r = row_by_key.get(key)
        if not r or not dg.get("breakthrough") or not r.get("start"):
            continue
        breaks.append({"date": dg.get("date") or r["start"][:10], "project": project_name(r, dg),
                       "text": dg["breakthrough"], "result": dg.get("result"), "inputs": r.get("n_user") or 0,
                       "session": key})
    breaks = sorted(breaks, key=lambda b: -b["inputs"])[:max_breaks]
    breaks.sort(key=lambda b: (b["date"], b["session"]))
    # 高峰
    peaks: dict[str, dict[str, Any]] = {}
    for label, field in (("输入最多", "inputs"), ("会话最多", "sessions"), ("Token 最多", "tokens")):
        for d in sorted(day_rows, key=lambda d: -d[field])[:peak_n if field == "inputs" else max(1, peak_n - 2)]:
            if d[field] <= 0:
                continue
            p = peaks.setdefault(d["date"], {"date": d["date"], "reasons": [], "inputs": d["inputs"],
                                             "sessions": d["sessions"], "tokens": d["tokens"],
                                             "top_project": d["projects"][0]["name"] if d["projects"] else None})
            p["reasons"].append(f"{label}（{d[field]:,}）" if field != "tokens" else f"{label}（{human_tokens(d[field])}）")
    peak_list = sorted(peaks.values(), key=lambda p: p["date"])
    # 换工具
    seen: dict[str, str] = {}
    for r in sorted((r for r in rows if r.get("start")), key=lambda r: r["start"]):
        seen.setdefault(r["tool"], r["start"][:10])
    tools = [{"date": d, "tool": t, "label": yc.LABELS.get(t, t)} for t, d in sorted(seen.items(), key=lambda kv: kv[1])]
    return {"projects_started": starts, "breakthroughs": breaks, "peaks": peak_list, "tools_first_seen": tools}


# ---------------------------------------------------------------- 渲染

def render(day_rows: list[dict[str, Any]], cands: dict[str, list[dict[str, Any]]], rows: list[dict[str, Any]],
           digests: dict[str, dict[str, Any]], since: str | None, until: str | None) -> str:
    L: list[str] = ["# 年度时间线", ""]
    if not day_rows:
        return "\n".join(L + ["范围内没有任何活动记录。", ""])
    tool_counts = collections.Counter(r["tool"] for r in rows if r.get("start"))
    L.append(f"范围：{day_rows[0]['date']} 至 {day_rows[-1]['date']}；有活动的天数 {len(day_rows)}；"
             f"会话 {sum(tool_counts.values())} 个；用户输入 {sum(d['inputs'] for d in day_rows):,} 条；"
             f"Token 约 {human_tokens(sum(d['tokens'] for d in day_rows))}（只统计能读到 Token 的来源）。")
    L.append("来源：" + "、".join(f"{yc.LABELS.get(t, t)} {n} 个会话" for t, n in tool_counts.most_common()) + "。")
    digested = sum(1 for r in rows if r["key"] in digests)
    L.append(f"摘要：{digested} / {len(rows)} 个会话有摘要；没有摘要的日子只显示统计和首条输入。")
    L.append("")
    by_month: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for d in day_rows:
        by_month[d["date"][:7]].append(d)
    first_m = dt.date.fromisoformat(day_rows[0]["date"]).replace(day=1)
    last_m = dt.date.fromisoformat(day_rows[-1]["date"]).replace(day=1)
    m = first_m
    while m <= last_m:
        key = m.strftime("%Y-%m")
        ds = by_month.get(key, [])
        if not ds:
            L += [f"## {key}", "", "（本月没有记录）", ""]
        else:
            tot_proj: collections.Counter = collections.Counter()
            for d in ds:
                for p in d["projects"]:
                    tot_proj[p["name"]] += p["share"] * max(1, d["inputs"])
            top = "、".join(k for k, _ in tot_proj.most_common(4) if k != "其它")
            L.append(f"## {key}")
            L.append("")
            L.append(f"{len(ds)} 天有活动；{sum(d['sessions'] for d in ds)} 个会话；{sum(d['inputs'] for d in ds):,} 条输入；"
                     f"{('Token 约 ' + human_tokens(sum(d['tokens'] for d in ds)) + '。') if sum(d['tokens'] for d in ds) else ''}"
                     f"主要项目：{top or '无'}。")
            L.append("")
            for d in ds:
                projs = "、".join(f"{p['name']} {round(p['share'] * 100)}%" for p in d["projects"][:3])
                tk = f"｜{human_tokens(d['tokens'])} Token" if d["tokens"] else ""
                L.append(f"- {d['date'][5:]}（{d['weekday']}）｜{d['sessions']} 个会话｜{d['inputs']} 条输入{tk}｜{projs}")
                detail = []
                if d["doing"]:
                    shown = "；".join(f"{x['project']}：{clip(x['text'], 44)}" if x["project"] != UNASSIGNED
                                      else clip(x["text"], 44) for x in d["doing"][:3])
                    more = f"（另 {len(d['doing']) - 3} 项）" if len(d["doing"]) > 3 else ""
                    detail.append("做了什么：" + shown + more)
                elif d["first_prompt"]:
                    detail.append("首条输入：" + clip(d["first_prompt"], 60))
                if d["breakthroughs"]:
                    detail.append("突破：" + "；".join(clip(x["text"], 50) for x in d["breakthroughs"][:2]))
                if detail:
                    L.append("  " + "。".join(detail))
            L.append("")
        m = (m.replace(day=28) + dt.timedelta(days=4)).replace(day=1)

    L += ["## 候选关键事件", "",
          "下面是按规则列出的候选，供挑选；是否入片由使用者决定。", ""]
    L += ["### 立项：项目首次出现", ""]
    if cands["projects_started"]:
        for s in cands["projects_started"]:
            tail = f"；首个会话：{clip(s['first_doing'], 40)}" if s["first_doing"] else ""
            L.append(f"- {s['date']}｜{s['project']}｜累计 {s['inputs']} 条输入、{s['active_days']} 天、"
                     f"{s['sessions']} 个会话｜首次出现在 {yc.LABELS.get(s['first_tool'], s['first_tool'])}{tail}")
    else:
        L.append("- （没有累计输入达到门槛的项目）")
    L += ["", "### 上线或突破：摘要里的突破", ""]
    if cands["breakthroughs"]:
        for b in cands["breakthroughs"]:
            L.append(f"- {b['date']}｜{b['project']}｜{clip(b['text'], 80)}｜{b['inputs']} 条输入")
    else:
        L.append("- （还没有带突破的摘要；先运行 digest.py）" if not digests else "- （摘要里没有写出突破）")
    L += ["", "### 高峰：用量或会话数的峰值日", ""]
    for p in cands["peaks"]:
        L.append(f"- {p['date']}｜{'、'.join(p['reasons'])}｜{p['sessions']} 个会话、{p['inputs']} 条输入"
                 + (f"｜主要项目：{p['top_project']}" if p["top_project"] else ""))
    L += ["", "### 换工具：某工具首次出现", ""]
    for i, t in enumerate(cands["tools_first_seen"]):
        L.append(f"- {t['date']}｜{t['label']}" + ("（最早的记录）" if i == 0 else "｜首次使用"))
    L.append("")
    return "\n".join(L)


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--work", default="./year-work", help="工作目录（默认 ./year-work）")
    ap.add_argument("--since", default=None, help="起始日期 YYYY-MM-DD（含）")
    ap.add_argument("--until", default=None, help="截止日期 YYYY-MM-DD（含）")
    ap.add_argument("--tools", default="all", help="只汇总这些来源；默认全部")
    ap.add_argument("--top-projects", type=int, default=30, help="候选「立项」最多列几个项目（默认 30）")
    ap.add_argument("--min-project-inputs", type=int, default=8, help="项目累计输入少于此值不列入「立项」（默认 8）")
    ap.add_argument("--max-breakthroughs", type=int, default=40, help="候选「突破」最多列几条（默认 40）")
    ap.add_argument("--peak-days", type=int, default=5, help="候选「高峰」按输入数取几天（默认 5）")
    args = ap.parse_args()

    work = Path(args.work).expanduser().resolve()
    since, until = yc.parse_day(args.since), yc.parse_day(args.until)
    tools = yc.parse_tools(args.tools)
    rows = [r for r in yc.load_jsonl(work / "index.jsonl")
            if r.get("tool") in tools and r.get("start") and not r.get("time_unreliable")]
    if not rows:
        raise SystemExit(f"{work / 'index.jsonl'} 不存在或没有会话，请先运行 extract.py")
    digests = {r["key"]: r for r in yc.load_jsonl(work / "digests.jsonl") if r.get("key") and r.get("doing")}
    rows = [r for r in rows if not ((since and r["start"][:10] < since) or (until and r["start"][:10] > until))
            or any((not since or d >= since) and (not until or d <= until) for d in (r.get("input_days") or {}))]

    days = build_days(rows, digests, since, until)
    day_rows = [day_row(days[d]) for d in sorted(days)]
    cands = candidates(rows, digests, day_rows, args.top_projects, args.min_project_inputs,
                       args.max_breakthroughs, args.peak_days)
    yc.write_jsonl(work / "days.jsonl", day_rows)
    yc.write_text(work / "timeline.md", render(day_rows, cands, rows, digests, since, until))
    yc.write_json(work / "candidates.json", cands)
    print(f"逐日 {len(day_rows)} 天 -> {work / 'days.jsonl'}")
    print(f"时间线 -> {work / 'timeline.md'}")
    print(f"候选事件：立项 {len(cands['projects_started'])}、突破 {len(cands['breakthroughs'])}、"
          f"高峰 {len(cands['peaks'])}、换工具 {len(cands['tools_first_seen'])} -> {work / 'candidates.json'}")
    print(f"摘要覆盖：{sum(1 for r in rows if r['key'] in digests)} / {len(rows)} 个会话")
    return 0


if __name__ == "__main__":
    sys.exit(main())
