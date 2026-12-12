"""Claude Code 适配器。

数据位置（三个平台相同）：<配置目录>/projects/<目录编码>/<会话>.jsonl
配置目录默认 ~/.claude，环境变量 CLAUDE_CONFIG_DIR 可改。子代理的记录在 <会话>/ 子目录里，不计入主会话。
输入历史 <配置目录>/history.jsonl：会话记录已被清理的会话只剩这里的用户输入（正文等级 prompts_only）。
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "claude-code"
LABEL = yc.LABELS[NAME]

# 用户消息里这些开头的文字不是真实键入：命令回显、钩子、通知、系统提醒、压缩后的续接说明
NOT_TYPED = ("<command-name>", "<command-message>", "<command-args>", "<local-command", "Caveat:",
             "<system-reminder>", "<task-notification>", "<user-prompt-submit-hook>", "[Request interrupted",
             "<bash-input>", "<bash-stdout>", "<bash-stderr>", "This session is being continued from a previous")
_TS = re.compile(r'"timestamp":"([^"]+)"')
_CWD = re.compile(r'"cwd":"((?:[^"\\]|\\.)*)"')


def config_dirs(ctx: yc.Context) -> list[Path]:
    default = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    return ctx.roots(NAME, [default])


def typed_text(entry: dict[str, Any]) -> str | None:
    """返回用户真实键入的文字；工具结果、技能预载、命令回显返回 None。"""
    if entry.get("isMeta") or entry.get("isCompactSummary") or entry.get("isVisibleInTranscriptOnly"):
        return None
    content = (entry.get("message") or {}).get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return None
        text = "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    else:
        return None
    text = text.strip()
    if not text or text.startswith(NOT_TYPED):
        return None
    return text


def probe(ctx: yc.Context) -> dict[str, Any]:
    found, reasons, size, files = [], [], 0, 0
    for cfg in config_dirs(ctx):
        projects = cfg / "projects"
        if not projects.is_dir():
            reasons.append(f"{projects} 不存在")
            continue
        found.append(str(projects))
        n = b = 0
        for sub in projects.iterdir():
            if sub.is_dir():
                for f in sub.glob("*.jsonl"):
                    n += 1
                    try:
                        b += f.stat().st_size
                    except OSError:
                        pass
        files += n
        size += b
        history = cfg / "history.jsonl"
        if history.is_file():
            found.append(str(history))
            size += history.stat().st_size
    return {"locations": found, "files": files, "bytes": size,
            "reason": None if found else "；".join(reasons) or "没有默认位置"}


def known_ids(ctx: yc.Context) -> set[str]:
    """本机还能找到的 Claude Code 会话标识（会话记录或输入历史里）。"""
    ids = {p.stem for p in _transcripts(ctx)}
    for cfg in config_dirs(ctx):
        path = cfg / "history.jsonl"
        if path.is_file():
            ids |= {str(e["sessionId"]) for e in yc.read_jsonl(path) if e.get("sessionId")}
    return ids


def _transcripts(ctx: yc.Context) -> list[Path]:
    out: list[Path] = []
    for cfg in config_dirs(ctx):
        projects = cfg / "projects"
        if projects.is_dir():
            out += sorted(projects.glob("*/*.jsonl"))
    return out


def _light(path: Path) -> yc.Session | None:
    """不解析全文：只读首尾取时间范围与工作目录。"""
    try:
        head, tail = yc.head_tail(path)
    except OSError:
        return None
    stamps = _TS.findall(head) + _TS.findall(tail)
    if not stamps:
        return None
    s = yc.Session(NAME, path.stem, str(path))
    for st in stamps:
        s.widen(st)
    m = _CWD.search(head)
    if m:
        try:
            s.cwd = yc.norm_path(json.loads('"' + m.group(1) + '"'))
        except ValueError:
            pass
    s.content = "full"
    return s


def _read(path: Path, seen: set[str]) -> yc.Session | None:
    s = yc.Session(NAME, path.stem, str(path))
    usage: dict[tuple[str, str], int] = {}
    has_user = has_ai = False
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            # 快速剔除：只处理用户、助手与标题记录；工具结果行体积最大，不解析
            if '"type":"user"' in line:
                if '"type":"tool_result"' in line:
                    continue
                kind = "user"
            elif '"type":"assistant"' in line:
                kind = "assistant"
            elif '"type":"ai-title"' in line or '"type":"custom-title"' in line:
                kind = "title"
            else:
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if not isinstance(entry, dict):
                continue
            if entry.get("isSidechain") or (kind != "title" and entry.get("type") != kind):
                continue
            uid = entry.get("uuid")
            if kind != "title" and uid:
                if uid in seen:
                    continue            # 续接或分叉会话里复制的历史记录，只在最早的文件里计一次
                seen.add(uid)
            when = entry.get("timestamp")
            s.widen(when)
            if not s.cwd and entry.get("cwd"):
                s.cwd = yc.norm_path(entry["cwd"])
            if kind == "title":
                title = entry.get("customTitle") or entry.get("aiTitle") or entry.get("title")
                if title and (entry.get("type") == "custom-title" or not s.title):
                    s.title = str(title)[:120]
            elif kind == "user":
                text = typed_text(entry)
                if text is not None:
                    s.user(text, when)
                    has_user = True
            else:
                message = entry.get("message") or {}
                texts = [b.get("text", "") for b in message.get("content") or []
                         if isinstance(b, dict) and b.get("type") == "text" and b.get("text", "").strip()]
                if texts:
                    s.ai("\n".join(texts), when)
                    has_ai = True
                u = message.get("usage") or {}
                model = message.get("model")
                if u and model and model != "<synthetic>":
                    total = sum(int(u.get(k) or 0) for k in (
                        "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))
                    key = (str(message.get("id") or uid), str(model))
                    if total > usage.get(key, -1):
                        usage[key] = total
                    s.models[str(model)] = s.models.get(str(model), 0) + 1
    if usage:
        s.tokens = sum(usage.values())
    if has_user and has_ai:
        s.content = "full"
    elif has_user:
        s.content = "prompts_only"
    return s if (s.start and (has_user or has_ai)) else None


def _merge(a: yc.Session, b: yc.Session) -> None:
    a.refs += b.refs
    a.widen(b.start)
    a.widen(b.end)
    a.title = a.title or b.title
    a.cwd = a.cwd or b.cwd
    if b.tokens:
        a.tokens = (a.tokens or 0) + b.tokens
    for k, v in b.models.items():
        a.models[k] = a.models.get(k, 0) + v
    a.turns += b.turns
    a.turns.sort(key=lambda t: yc.to_local(t[1]) or a.start)
    roles = {t[0] for t in a.turns}
    a.content = "full" if {"user", "ai"} <= roles else "prompts_only" if "user" in roles else a.content


def _history(ctx: yc.Context) -> dict[str, dict[str, Any]]:
    """输入历史：会话 ID -> {cwd, items: [(时间, 文字)]}。"""
    out: dict[str, dict[str, Any]] = {}
    seen: set[tuple[str, Any]] = set()
    for cfg in config_dirs(ctx):
        path = cfg / "history.jsonl"
        if not path.is_file():
            continue
        for entry in yc.read_jsonl(path):
            sid = entry.get("sessionId")
            text = str(entry.get("display") or "").strip()
            when = yc.to_local(entry.get("timestamp"))
            if not sid or not when or not text or text.startswith("/"):
                continue
            if (sid, entry.get("timestamp")) in seen:
                continue
            seen.add((sid, entry.get("timestamp")))
            item = out.setdefault(sid, {"cwd": None, "items": [], "ref": str(path)})
            item["cwd"] = item["cwd"] or yc.norm_path(entry.get("project"))
            item["items"].append((when, text))
    return out


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    seen: set[str] = set()
    done: set[str] = set()
    files = _transcripts(ctx)
    if not light:     # 按修改时间从早到晚读，重复的历史记录归属最早的会话
        files.sort(key=lambda p: p.stat().st_mtime)
    merged: dict[str, yc.Session] = {}
    for path in files:
        s = _light(path) if light else _read(path, seen)
        if not s:
            continue
        if s.id in merged:      # 会话中途换了工作目录时，同一个会话 ID 会出现在两个项目目录里
            _merge(merged[s.id], s)
        else:
            merged[s.id] = s
    for s in merged.values():
        done.add(s.native_id)
        yield s
    for sid, item in _history(ctx).items():
        if sid in done:
            continue
        s = yc.Session(NAME, sid, f"{item['ref']}#{sid}")
        s.cwd = item["cwd"]
        for when, text in sorted(item["items"], key=lambda x: x[0]):
            s.widen(when)
            s.user(text, when)
        s.content = "prompts_only"
        s.extra["note"] = "完整记录已被清理，只剩输入历史"
        yield s
