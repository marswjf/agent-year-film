"""Antigravity 适配器（桌面版）。命令行版见 antigravity_cli.py，数据结构相同，只是根目录不同。

数据位置：~/.gemini/antigravity（命令行版 ~/.gemini/antigravity-cli）。
  conversation_summaries.db    摘要库
      conversation_summaries.raw_summary（protobuf）：标题、创建与最后修改时间、工作区
      conversations_fts：全文索引分块，user_body / agent_body 是用户与助手文字，
                         *_step_byte_offsets 给出每个步骤在正文里的字节偏移
  brain/<会话>/                工件 task.md、implementation_plan.md、walkthrough.md 及其 .metadata.json；
                               新版会话还有 .system_generated/logs/transcript.jsonl（逐步完整记录，优先使用）
  annotations/<会话>.pbtxt     只有最后查看时间，用于没有其他记录的会话
  conversations/               加密或不可解析的二进制，不读取，只统计数量
正文等级：有 transcript 或全文索引文字为 full；只有标题或工件为 summary；其余为 none。
macOS 与 Linux 的位置按同样的 ~/.gemini 推断，未在这两个平台验证。
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
import sys
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "antigravity"
LABEL = yc.LABELS[NAME]
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
ARTIFACTS = ("task.md", "implementation_plan.md", "walkthrough.md")


def default_roots() -> list[Path]:
    return [Path.home() / ".gemini" / "antigravity"]


def roots(ctx: yc.Context) -> list[Path]:
    return ctx.roots(NAME, default_roots())


# ---------------------------------------------------------------- protobuf 最小解析

def _varint(data: bytes, pos: int) -> tuple[int, int]:
    value = 0
    for shift in range(0, 70, 7):
        byte = data[pos]
        pos += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
    raise ValueError("无效的 protobuf 整数")


def wire_fields(data: bytes) -> list[tuple[int, int, Any]]:
    pos, out = 0, []
    while pos < len(data):
        tag, pos = _varint(data, pos)
        field, kind = tag >> 3, tag & 7
        if kind == 0:
            value, pos = _varint(data, pos)
        elif kind == 2:
            length, pos = _varint(data, pos)
            value, pos = data[pos:pos + length], pos + length
        elif kind == 1:
            value, pos = data[pos:pos + 8], pos + 8
        elif kind == 5:
            value, pos = data[pos:pos + 4], pos + 4
        else:
            raise ValueError("不支持的 protobuf 类型")
        out.append((field, kind, value))
    return out


def parse_summary(blob: bytes | None) -> dict[str, Any]:
    """raw_summary 的已知字段：1 标题、2 步数、3 最后修改、7 创建、10 最后一次用户输入、9 工作区。"""
    result: dict[str, Any] = {}
    if not blob:
        return result

    def stamp(value: bytes) -> dt.datetime | None:
        seconds = next((v for f, k, v in wire_fields(value) if f == 1 and k == 0), None)
        return yc.to_local(seconds) if seconds else None

    try:
        for field, kind, value in wire_fields(bytes(blob)):
            if field == 1 and kind == 2:
                result["title"] = value.decode("utf-8", "replace")
            elif field == 2 and kind == 0:
                result["steps"] = value
            elif field == 3 and kind == 2:
                result["modified"] = stamp(value)
            elif field == 7 and kind == 2:
                result["created"] = stamp(value)
            elif field == 10 and kind == 2:
                result["last_user"] = stamp(value)
            elif field == 9 and kind == 2 and "workspace" not in result:
                uri = next((v for f, k, v in wire_fields(value) if f == 1 and k == 2), b"")
                result["workspace"] = uri.decode("utf-8", "replace")
    except (ValueError, IndexError):
        pass
    return result


def split_steps(body: str | None, offsets: Any) -> list[str]:
    """按字节偏移把 user_body / agent_body 切成每步一段文字。"""
    if body is None or not offsets:
        return []
    try:
        pairs = json.loads(offsets if isinstance(offsets, str) else bytes(offsets).decode("utf-8"))
    except (ValueError, TypeError):
        return []
    raw = body.encode("utf-8")
    cuts = sorted(int(p[1]) for p in pairs if isinstance(p, list) and len(p) == 2)
    cuts.append(len(raw))
    return [raw[cuts[i]:cuts[i + 1]].decode("utf-8", "replace") for i in range(len(cuts) - 1)]


def _ns(value: Any) -> dt.datetime | None:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return yc.to_local(number / 1e9) if number > 0 else None


# ---------------------------------------------------------------- 各来源

def load_summaries(root: Path, ctx: yc.Context, tag: str) -> dict[str, dict[str, Any]]:
    db_path = root / "conversation_summaries.db"
    if not db_path.is_file():
        return {}
    try:
        db = yc.open_sqlite_ro(db_path, ctx, tag)
    except sqlite3.Error as exc:
        ctx.note(tag, f"摘要库无法打开：{exc}")
        return {}
    out: dict[str, dict[str, Any]] = {}
    try:
        try:
            for cid, title, preview, workspace_uris, parent, raw in db.execute(
                    "SELECT conversation_id, title, preview, workspace_uris, parent_conversation_id, raw_summary "
                    "FROM conversation_summaries"):
                info = parse_summary(raw)
                try:
                    uris = json.loads(workspace_uris or "[]")
                except ValueError:
                    uris = []
                info["title"] = info.get("title") or title or None
                info["preview"] = preview or None
                info["cwd"] = yc.uri_to_path(uris[0] if uris else None) or yc.uri_to_path(info.get("workspace"))
                info["parent"] = parent or None
                out[str(cid)] = info
        except sqlite3.Error as exc:
            ctx.note(tag, f"摘要表读取失败：{exc}")
        try:
            for (cid, chunk, last_modified, last_step, title, user_body, agent_body, user_off, agent_off
                 ) in db.execute(
                    "SELECT conversation_id, CAST(chunk_index AS INTEGER), last_modified_time, last_step_created_at, "
                    "title, user_body, agent_body, user_step_byte_offsets, agent_step_byte_offsets "
                    "FROM conversations_fts ORDER BY conversation_id, CAST(chunk_index AS INTEGER)"):
                info = out.setdefault(str(cid), {})
                if chunk == -1:
                    info["fts_modified"] = _ns(last_modified)
                    info["fts_last_step"] = _ns(last_step)
                    if title and not info.get("title"):
                        info["title"] = title
                    continue
                info.setdefault("users", []).extend(t.strip() for t in split_steps(user_body, user_off) if t.strip())
                info.setdefault("agents", []).extend(t.strip() for t in split_steps(agent_body, agent_off) if t.strip())
        except sqlite3.Error:
            pass     # 没有全文索引表时只用摘要
    finally:
        db.close()
    return out


def collect_brain(root: Path) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    brain = root / "brain"
    if not brain.is_dir():
        return out
    for folder in brain.iterdir():
        if not (folder.is_dir() and UUID.match(folder.name)):
            continue
        times: list[dt.datetime] = []
        names: list[str] = []
        for name in ARTIFACTS:
            if (folder / name).is_file():
                names.append(name)
                meta = folder / (name + ".metadata.json")
                if meta.is_file():
                    try:
                        when = yc.to_local(json.loads(meta.read_text(encoding="utf-8")).get("updatedAt"))
                    except (OSError, ValueError):
                        when = None
                    if when:
                        times.append(when)
        transcript = folder / ".system_generated" / "logs" / "transcript.jsonl"
        try:
            mtimes = [p.stat().st_mtime for p in folder.glob("*.md")] or [folder.stat().st_mtime]
        except OSError:
            mtimes = []
        out[folder.name] = {"dir": folder, "artifacts": names, "times": times, "mtimes": mtimes,
                            "transcript": transcript if transcript.is_file() else None}
    return out


def collect_annotations(root: Path) -> dict[str, dt.datetime | None]:
    out: dict[str, dt.datetime | None] = {}
    folder = root / "annotations"
    if folder.is_dir():
        for path in folder.glob("*.pbtxt"):
            if UUID.match(path.name):
                m = re.search(r"seconds:(\d+)", path.read_text(encoding="utf-8", errors="replace"))
                out[path.name[:36]] = yc.to_local(int(m.group(1))) if m else None
    return out


def known_ids(root: Path, ctx: yc.Context, tag: str) -> set[str]:
    ids = set(load_summaries(root, ctx, tag)) | set(collect_brain(root)) | set(collect_annotations(root))
    conv = root / "conversations"
    if conv.is_dir():
        ids |= {p.name[:36] for p in conv.iterdir() if UUID.match(p.name)}
    return ids


def read_transcript(path: Path, s: yc.Session) -> bool:
    """transcript.jsonl 逐步记录：用户输入包在 <USER_REQUEST> 里，助手回复是 PLANNER_RESPONSE。"""
    got = False
    for entry in yc.read_jsonl(path):
        s.widen(entry.get("created_at"))
        kind = entry.get("type")
        if kind == "USER_INPUT":
            content = entry.get("content") or ""
            m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", content, re.S)
            s.user(m.group(1) if m else content, entry.get("created_at"))
            got = True
        elif kind == "PLANNER_RESPONSE":
            if (entry.get("content") or "").strip():
                s.ai(entry["content"], entry.get("created_at"))
            if entry.get("model"):
                s.models[str(entry["model"])] = s.models.get(str(entry["model"]), 0) + 1
            got = True
    return got


def scan_root(ctx: yc.Context, tool: str, root: Path, light: bool, skip: set[str]) -> Iterator[yc.Session]:
    summaries = load_summaries(root, ctx, tool)
    brains = collect_brain(root)
    annotations = collect_annotations(root)
    conv = root / "conversations"
    binary_ids = {p.name[:36] for p in conv.iterdir() if UUID.match(p.name)} if conv.is_dir() else set()
    ids = (set(summaries) | set(brains) | set(annotations) | binary_ids) - skip
    for cid in sorted(ids):
        info = summaries.get(cid) or {}
        brain = brains.get(cid)
        s = yc.Session(tool, cid, str(brain["dir"]) if brain else str(root / "conversation_summaries.db"))
        s.title = info.get("title") or None
        s.cwd = info.get("cwd")
        s.extra["parent"] = info.get("parent")
        transcript = brain["transcript"] if brain else None
        got = False
        if transcript is not None and not light:
            got = read_transcript(transcript, s)
        if not got:
            users, agents = info.get("users") or [], info.get("agents") or []
            if not light:
                for u in users:
                    s.user(u)
                if agents:
                    s.note("【AI 回复（节选）】\n" + "\n\n".join(a[:300] for a in agents[-8:]))
            got = bool(users or agents) or (light and transcript is not None)
        if not light:
            if info.get("title") or info.get("preview"):
                s.turns.insert(0, ("note", None, f"【会话标题】{info.get('title') or ''}\n【摘要预览】{(info.get('preview') or '')[:800]}"))
            if brain:
                for name in ARTIFACTS:
                    f = brain["dir"] / name
                    if f.is_file():
                        s.note(f"【工件 {name}】\n" + f.read_text(encoding="utf-8", errors="replace")[:3000])
        for key in ("created", "modified", "last_user", "fts_modified", "fts_last_step"):
            if info.get(key):
                s.widen(info[key])
        if not s.start and brain and brain["times"]:
            for when in brain["times"]:
                s.widen(when)
        if not s.start and annotations.get(cid):
            s.widen(annotations[cid])
        if not s.start and brain:
            for stamp in brain["mtimes"]:
                s.widen(stamp)
        if brain:
            for when in brain["times"]:
                s.widen(when)
        if got:
            s.content = "full"
        elif (brain and brain["artifacts"]) or s.title:
            s.content = "summary"
        yield s


def probe_root(root: Path) -> dict[str, Any]:
    if not root.is_dir():
        return {"locations": [], "files": 0, "bytes": 0, "reason": f"{root} 不存在"}
    files = total = 0
    for sub, pats in (("brain", ("*.md", "*.jsonl")), ("annotations", ("*.pbtxt",))):
        if (root / sub).is_dir():
            n, b = yc.dir_size(root / sub, pats)
            files += n
            total += b
    db = root / "conversation_summaries.db"
    if db.is_file():
        files += 1
        total += db.stat().st_size
    conv = root / "conversations"
    reason = None
    if not db.is_file() and not (root / "brain").is_dir():
        reason = f"{root} 存在，但没有摘要库和 brain 目录"
    return {"locations": [str(root)], "files": files, "bytes": total, "reason": reason}


def probe(ctx: yc.Context) -> dict[str, Any]:
    results = [probe_root(r) for r in roots(ctx)]
    locations = [loc for r in results for loc in r["locations"]]
    return {"locations": locations, "files": sum(r["files"] for r in results),
            "bytes": sum(r["bytes"] for r in results),
            "reason": None if locations else "；".join(r["reason"] for r in results if r["reason"]) or "没有默认位置"}


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    for root in roots(ctx):
        if root.is_dir():
            yield from scan_root(ctx, NAME, root, light, set())
