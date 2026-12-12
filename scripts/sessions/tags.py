#!/usr/bin/env python3
"""标签：从清洗后的对话里提取做片子用的短标签（功能、效果、术语、数字、沉淀物、麻烦），再按主线归并。

摘要（digest.py）回答「这一天在做什么」，粒度是会话；标签回答「做成了哪些能叫出名字的东西」，粒度是功能。
片子里挂在彗星身上的每一条字，最好都能在这里找到出处和日期。

三步，后两步可选，都复用 digest.py 的接口、缓存、限速和脱敏：

    python tags.py --plan                              # 不发请求，估算请求次数
    python tags.py --pilot 3 --yes                     # 先试 3 个请求，看提取质量
    python tags.py --yes                               # 第一步：逐会话提取 → <work>/tags_raw.jsonl
    python tags.py --docs --tracks tracks.json --yes   # 第二步（可选）：细读各主线的项目文档 → tags_docs.jsonl
    python tags.py --merge --tracks tracks.json --yes  # 第三步：按主线归并 → tags.json 和 tags.md

主线表 tracks.json 和 build_year_data.py 用的是同一份，另可加两项：
    "names": { "bot": "家庭记账助手" }                  主线的显示名，写进归并的提示里
    "docs":  { "bot": ["D:/proj/bot/README.md", "D:/proj/bot/docs"] }   可供细读的文档或目录（.md .txt）

提示词在 prompts/tags/，可以按自己的片子改：想多提一类（比如「合作的人」「踩过的坑」），在 fields1.txt 加一个字段，
在 fields2.txt 加对应的归并项即可，脚本原样透传不认识的字段。改了提示词，已有结果的版本号对不上，会重新提取。
对话正文和文档会发给接口，必须先征得使用者同意；确认后加 --yes。
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import digest as dg  # noqa: E402
import yfcommon as yc  # noqa: E402

PDIR = Path(__file__).resolve().parent / "prompts" / "tags"
KINDS = ("f", "t", "m", "s", "p")
DOC_CHARS, DOC_FILE_CHARS, MERGE_CHARS = 30000, 14000, 26000


def prompts(lang: str) -> dict[str, str]:
    texts = {p.stem: p.read_text(encoding="utf-8").strip() for p in sorted(PDIR.glob("*.txt"))}
    out = {k: dg.render(v, lang=lang) for k, v in texts.items()}
    out["version"] = hashlib.sha1((lang + "".join(texts[k] for k in sorted(texts))).encode("utf-8")).hexdigest()[:8]
    return out


def num(value: Any) -> str:
    m = re.search(r"\d+", str(value))
    return m.group(0) if m else ""


# ---------------------------------------------------------------- 第一步：逐会话

def extract(api: dg.Api, pr: dict[str, str], work: Path, batch: list[dict[str, Any]], part: tuple[int, str] | None = None) -> list[dict[str, Any]]:
    """一个请求：若干个短会话，或一个长会话的一块。返回每个会话一行。"""
    texts = [part[1]] if part else [dg.unit_text(work, u) for u in batch]
    blocks = "\n\n".join(dg.unit_block(str(i + 1), u, t) for i, (u, t) in enumerate(zip(batch, texts)))
    res = api.chat(pr["system1"], pr["fields1"] + "\n\n" + blocks, pr["version"], 1200 + 900 * len(batch))["json"]
    items = res.get("results") if isinstance(res.get("results"), list) else [res]
    by = {num(x.get("unit")): x for x in items if isinstance(x, dict)}
    rows = []
    for i, u in enumerate(batch):
        x = by.get(str(i + 1)) or (items[i] if len(items) == len(batch) and isinstance(items[i], dict) else None)
        row = {"key": u["key"], "date": (u.get("start") or "")[:10], "tool": u["tool"], "project": u.get("project"),
               "part": part[0] if part else 0, "version": pr["version"], "missing": x is None}
        for k, v in (x or {}).items():
            if k != "unit":
                row[k] = v
        for k in KINDS:
            row[k] = row.get(k) if isinstance(row.get(k), list) else []
        rows.append(row)
    return rows


def pass1(args: argparse.Namespace, work: Path, api: dg.Api | None, pr: dict[str, str]) -> None:
    units, counts = dg.load_units(work, yc.parse_tools(args.tools), args.since, args.until, args.min_chars)
    out = work / "tags_raw.jsonl"
    done = set()
    if out.exists() and not args.redo:
        done = {(r["key"], r.get("part", 0)) for r in yc.load_jsonl(out) if r.get("version") == pr["version"] and not r.get("missing")}
    batches, longs = dg.plan_batches(units, args.batch_chars, args.batch_max)
    jobs: list[tuple[list[dict[str, Any]], tuple[int, str] | None]] = []
    for b in batches:
        todo = [u for u in b if (u["key"], 0) not in done]
        if todo:
            jobs.append((todo, None))
    for u in longs:
        if api is None:      # 估算时不读正文，按字数算块数
            n = min(args.max_chunks, -(-u["size"] // args.chunk_chars))
            jobs.extend(([u], (i, "")) for i in range(n) if (u["key"], i) not in done)
            continue
        for i, chunk in enumerate(dg.split_chunks(dg.unit_text(work, u), args.chunk_chars, args.max_chunks)):
            if (u["key"], i) not in done:
                jobs.append(([u], (i, chunk)))
    print(f"会话 {len(units)} 个（范围内 {counts.get('in_scope', 0)}），已有结果 {len(done)} 条，待发请求 {len(jobs)} 个")
    if api is None:
        return
    if args.pilot:
        jobs = jobs[:: max(1, len(jobs) // args.pilot)][: args.pilot]
    n_ok = 0
    with out.open("a", encoding="utf-8") as fh, ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        futures = {pool.submit(extract, api, pr, work, b, part): b for b, part in jobs}
        for i, fut in enumerate(as_completed(futures), 1):
            try:
                rows = fut.result()
            except dg.ApiFatal as exc:
                raise SystemExit(str(exc))
            except Exception as exc:  # 单个请求失败不影响其余，重跑时会补
                print(f"  失败 {futures[fut][0]['key']}：{str(exc)[:120]}")
                continue
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
                n_ok += not r["missing"]
            fh.flush()
            if i % 10 == 0 or i == len(jobs):
                print(f"  {i}/{len(jobs)} 个请求，{dict(api.stats)}")
    print(f"写入 {n_ok} 条 → {out}")
    if args.pilot:
        for r in yc.load_jsonl(out)[-3:]:
            print(json.dumps({k: r[k] for k in ("date", "project", *KINDS)}, ensure_ascii=False)[:600])


# ---------------------------------------------------------------- 第二步：项目文档

def doc_parts(paths: list[str]) -> list[tuple[list[str], str]]:
    files: list[Path] = []
    for raw in paths:
        p = Path(raw).expanduser()
        files += sorted(q for q in p.rglob("*") if q.suffix.lower() in (".md", ".txt")) if p.is_dir() else [p] if p.is_file() else []
    parts, names, cur = [], [], ""
    for f in files:
        text = f.read_text(encoding="utf-8", errors="replace")
        if len(text) > DOC_FILE_CHARS:     # 长文档取开头和结尾：用意多写在开头
            text = text[: DOC_FILE_CHARS * 3 // 4] + "\n……\n" + text[-DOC_FILE_CHARS // 4:]
        block = f"===== 文档 {f.name} =====\n{text}"
        if cur and len(cur) + len(block) > DOC_CHARS:
            parts.append((names, cur))
            names, cur = [], ""
        names.append(f.name)
        cur += ("\n\n" if cur else "") + block
    if cur:
        parts.append((names, cur))
    return parts


def pass_docs(args: argparse.Namespace, work: Path, api: dg.Api | None, pr: dict[str, str], spec: dict[str, Any]) -> None:
    out = work / "tags_docs.jsonl"
    rows = []
    for tid, paths in (spec.get("docs") or {}).items():
        parts = doc_parts(paths)
        print(f"文档：{tid}，{sum(len(n) for n, _ in parts)} 个文件，{len(parts)} 个请求")
        if api is None:
            continue
        for names, text in parts[: args.pilot or None]:
            body, _ = dg.textutil.redact(text)
            try:
                res = api.chat(pr["docs_system"], pr["docs_fields"] + "\n\n" + body, pr["version"], 6000)["json"]
            except dg.ApiFatal as exc:
                raise SystemExit(str(exc))
            except Exception as exc:
                print(f"  失败 {names[0]}：{str(exc)[:120]}")
                continue
            rows.append({"track": tid, "files": names, **res})
    if api is not None:
        yc.write_jsonl(out, rows)
        print(f"写入 {len(rows)} 条 → {out}")


# ---------------------------------------------------------------- 第三步：按主线归并

def lines_of(rows: list[dict[str, Any]]) -> list[str]:
    out = []
    for r in sorted(rows, key=lambda r: r["date"]):
        d = r["date"]
        for kind, label in (("f", "功能"), ("t", "术语"), ("m", "数字"), ("s", "沉淀")):
            for x in r.get(kind) or []:
                if isinstance(x, list) and x:
                    out.append(f"{d}｜{label}｜" + "｜".join(str(v) for v in x[:3]))
        for x in r.get("p") or []:
            out.append(f"{d}｜麻烦｜{x if isinstance(x, str) else x[0]}")
    return out


def doc_lines(rows: list[dict[str, Any]]) -> list[str]:
    out = []
    for r in rows:
        if r.get("purpose"):
            out.append(f"文档｜用意｜{r['purpose']}")
        for m in r.get("modules") or []:
            for f in (m.get("features") or []) if isinstance(m, dict) else []:
                if isinstance(f, list) and f:
                    out.append(f"文档｜功能｜{f[0]}｜{f[1] if len(f) > 1 else ''}｜模块 {m.get('name', '')}")
        for x in r.get("t") or []:
            if isinstance(x, list) and x:
                out.append(f"文档｜术语｜{x[0]}｜{x[1] if len(x) > 1 else ''}")
    return out


def pass_merge(args: argparse.Namespace, work: Path, api: dg.Api | None, pr: dict[str, str], spec: dict[str, Any]) -> None:
    owner = {name: tid for tid, names in (spec.get("tracks") or {}).items() for name in names}
    groups: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    seen = set()
    for r in yc.load_jsonl(work / "tags_raw.jsonl"):
        if r.get("missing") or (r["key"], r.get("part", 0)) in seen:
            continue
        seen.add((r["key"], r.get("part", 0)))
        groups[owner.get(r.get("project") or "", "_other")].append(r)
    docs = collections.defaultdict(list)
    for r in yc.load_jsonl(work / "tags_docs.jsonl") if (work / "tags_docs.jsonl").exists() else []:
        docs[r["track"]].append(r)
    result: dict[str, Any] = {}
    for tid, rows in groups.items():
        if tid == "_other" and not args.with_other:
            continue
        lines = doc_lines(docs.get(tid, [])) + lines_of(rows)
        parts, cur = [], []
        for ln in lines:
            if cur and sum(len(x) for x in cur) + len(ln) > MERGE_CHARS:
                parts.append(cur)
                cur = []
            cur.append(ln)
        if cur:
            parts.append(cur)
        name = (spec.get("names") or {}).get(tid, tid)
        print(f"归并：{name}，{len(lines)} 条，分 {len(parts)} 段")
        if api is None or not parts:
            continue
        head = f"主线：{name}\n\n{pr['fields2']}\n\n"
        try:
            outs = [api.chat(pr["system2"], head + f"条目（第 {i + 1}/{len(parts)} 段）：\n" + "\n".join(p), pr["version"], 12000)["json"] for i, p in enumerate(parts)]
            while len(outs) > 1:        # 分段归并的结果再两两合成一份
                merged = []
                for i in range(0, len(outs), 3):
                    grp = outs[i:i + 3]
                    merged.append(grp[0] if len(grp) == 1 else api.chat(
                        pr["system2"], head + "下面是分段归并的结果，请合成一份（同名功能合并、模块重新分好、总数仍按上面的上限）：\n"
                        + "\n".join(json.dumps(o, ensure_ascii=False) for o in grp), pr["version"], 16000)["json"])
                outs = merged
        except dg.ApiFatal as exc:
            raise SystemExit(str(exc))
        except Exception as exc:
            print(f"  失败：{str(exc)[:160]}")
            continue
        result[tid] = {"name": name, "raw_lines": len(lines), **outs[0]}
    if api is None:
        return
    yc.write_json(work / "tags.json", result)
    md = ["# 标签（自动生成，重跑会覆盖）", "",
          "功能是挂在彗星下面的标签，效果是它带来的变化，术语是体现专业的小标签。日期是对话里最早出现的那天。",
          "这份表是候选：片子里用哪些、叫什么，由使用者定；功能名最好回到项目里核对真实叫法。", ""]
    for tid, g in result.items():
        md += [f"## {g['name']}（{tid}）", "", "**它是什么（候选）**：" + "；".join(g.get("descriptor") or []), "", "**真实用意**：" + str(g.get("purpose") or ""), ""]
        for m in g.get("modules") or []:
            md += [f"### {m.get('name', '')}", "", "| 日期 | 功能 | 效果 | 分量 |", "|---|---|---|---|"]
            md += [f"| {f.get('date', '')} | {f.get('name', '')} | {f.get('effect', '')} | {f.get('weight', '')} |" for f in m.get("features") or []]
            md.append("")
        md += ["### 术语", "", "| 首次 | 术语 | 作用 | 分量 |", "|---|---|---|---|"]
        md += [f"| {t.get('date', '')} | {t.get('term', '')} | {t.get('role', '')} | {t.get('weight', '')} |" for t in g.get("tech") or []]
        md += ["", "### 数字", ""] + [f"- {m.get('date', '')} {m.get('text', '')}（{m.get('about', '')}）" for m in g.get("metrics") or []] + [""]
    yc.write_text(work / "tags.md", "\n".join(md))
    print(f"→ {work / 'tags.json'}\n→ {work / 'tags.md'}")


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description="从清洗后的对话里提取做片子用的短标签，再按主线归并", formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    yc.add_common_args(ap)
    ap.add_argument("--tools", default="all", help="只处理这些来源，逗号分隔；默认全部")
    ap.add_argument("--since", default=None, help="起始日期 YYYY-MM-DD（含）")
    ap.add_argument("--until", default=None, help="截止日期 YYYY-MM-DD（含）")
    ap.add_argument("--plan", action="store_true", help="不发请求，只估算")
    ap.add_argument("--pilot", type=int, default=0, metavar="N", help="只发 N 个请求先试")
    ap.add_argument("--docs", action="store_true", help="第二步：细读主线表里列出的项目文档")
    ap.add_argument("--merge", action="store_true", help="第三步：按主线归并成 tags.json 和 tags.md")
    ap.add_argument("--tracks", metavar="文件", help="主线表 JSON（--docs 和 --merge 需要）")
    ap.add_argument("--with-other", action="store_true", help="归并时把没有归入主线的项目也并成一组")
    ap.add_argument("--yes", action="store_true", help="确认已征得使用者同意，允许把清洗后的正文和文档发送到接口")
    ap.add_argument("--env", metavar="文件", help="KEY=VALUE 文件，读取 YEAR_FILM_BASE_URL / API_KEY / MODEL；环境变量优先")
    ap.add_argument("--base-url", help="覆盖 YEAR_FILM_BASE_URL")
    ap.add_argument("--model", help="覆盖 YEAR_FILM_MODEL")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--rate-per-hour", type=int, default=600)
    ap.add_argument("--timeout", type=int, default=600)
    ap.add_argument("--max-output-tokens", type=int, default=32000)
    ap.add_argument("--min-chars", type=int, default=200, help="清洗后正文少于此字数的会话不提取（默认 200）")
    ap.add_argument("--batch-chars", type=int, default=24000)
    ap.add_argument("--batch-max", type=int, default=6)
    ap.add_argument("--chunk-chars", type=int, default=24000)
    ap.add_argument("--max-chunks", type=int, default=6)
    ap.add_argument("--lang", default="中文")
    ap.add_argument("--redo", action="store_true", help="忽略已有结果，全部重做")
    args = ap.parse_args()
    work = Path(args.work).expanduser()
    pr = prompts(args.lang)
    spec = json.loads(Path(args.tracks).read_text(encoding="utf-8")) if args.tracks else {}
    if (args.docs or args.merge) and not spec:
        raise SystemExit("--docs 和 --merge 需要 --tracks <主线表>")
    api = None
    if not args.plan:
        if not args.yes:
            raise SystemExit("会把清洗后的对话正文（和 --docs 指定的文档）发给接口。先向使用者说明并得到同意，再加 --yes。只想估算请加 --plan。")
        cfg = dg.get_config(args, need_key=True)
        api = dg.Api(cfg["YEAR_FILM_BASE_URL"], cfg["YEAR_FILM_API_KEY"], cfg["YEAR_FILM_MODEL"], work / "cache" / "tags",
                     args.rate_per_hour, args.timeout, args.max_output_tokens)
    if args.docs:
        pass_docs(args, work, api, pr, spec)
    elif args.merge:
        pass_merge(args, work, api, pr, spec)
    else:
        pass1(args, work, api, pr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
