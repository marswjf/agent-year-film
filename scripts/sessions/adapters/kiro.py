"""Kiro 适配器。

数据位置：<应用数据>/Kiro/User/globalStorage/kiro.kiroagent/<工作区哈希>/*.chat
  Windows  %APPDATA%\\Kiro\\User        macOS  ~/Library/Application Support/Kiro/User
  Linux    ~/.config/Kiro/User（macOS 与 Linux 路径未在这两个平台验证）

每个 .chat 不是一次完整任务，而是智能体循环里某次模型请求时的对话快照：同一个 executionId 下有许多个，
快照随循环逐步变长。一次执行通常只有一条触发消息（用户键入、钩子或 spec 任务指令），
所以本适配器按「日期 × 工作区」把当天该工作区的各次执行合并成一个会话：
- 每次执行只读它最长的那个快照（按文件大小选），取最后一条触发消息和之后最后一段助手回复；
- 没有用户键入的执行（钩子、spec 任务、续跑）记一行“自动执行”，不计入用户输入条数；
- 工作区哈希 = sha256(工作区路径)[:32]，路径取自 workspace-sessions、workspaceStorage 反推。
Kiro 不记录逐请求 Token，tokens 为空。
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import sys
import urllib.parse
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "kiro"
LABEL = yc.LABELS[NAME]

SYSTEM_STARTS = ("# System Prompt", "<identity>")
PREAMBLE = re.compile(r"## Included Rules.*?number one priority is my request\.", re.S)
BLOCKS = [re.compile(p, re.S) for p in (
    r"<user-rule[^>]*>.*?</user-rule>", r"<steering-reminder>.*?</steering-reminder>",
    r"<EnvironmentContext>.*?</EnvironmentContext>", r"<implicit-rules>.*?</implicit-rules>",
    r"<current_context>.*?</current_context>",
)]
PRECEDENCE = re.compile(r"Workspace-level rules take precedence over global-level rules when conflicts exist\.")
TRIGGERS = ("user", "hook", "spec_task", "summary_request", "transfer")
SPEC_TASK_START = "Follow these instructions for user requests related to spec tasks"
BOILERPLATE_BOT = ("I will follow these instructions.", "Understood.")

_EXEC_ID = re.compile(r'"executionId"\s*:\s*"([^"]+)"')
_START = re.compile(r'"startTime"\s*:\s*(\d+)')
_END = re.compile(r'"endTime"\s*:\s*(\d+)')


def user_dirs(ctx: yc.Context) -> list[Path]:
    return ctx.roots(NAME, [yc.app_data_dir() / "Kiro" / "User"])


def agent_root(user_dir: Path) -> Path:
    return user_dir / "globalStorage" / "kiro.kiroagent"


def classify_human(content: str) -> tuple[str, str]:
    """返回 (类别, 用户键入的文字)。类别：system、spec_task、summary_request、transfer、hook、steering、user。"""
    head = content.lstrip()
    if head.startswith(SYSTEM_STARTS):
        return "system", ""
    if head.startswith(SPEC_TASK_START):
        return "spec_task", ""
    if head.startswith("[SYSTEM NOTE: This is an automated summar"):
        return "summary_request", ""
    rest = PREAMBLE.sub("", content)
    for pattern in BLOCKS:
        rest = pattern.sub("", rest)
    rest = PRECEDENCE.sub("", rest).strip()
    if rest.startswith("<ADDITIONAL_INSTRUCTIONS>"):
        return "hook", ""
    if rest.startswith("CONTEXT TRANSFER:"):
        return "transfer", ""
    if rest.startswith("Implement the task from the markdown document"):
        return "spec_task", ""
    if not rest:
        return "steering", ""
    return "user", rest


def kiro_turn(path: Path) -> tuple[str, str, str]:
    """一次执行：返回 (触发类别, 用户输入, 最后一段助手回复)。"""
    try:
        item = json.loads(path.read_text(encoding="utf-8", errors="replace"))
    except (OSError, ValueError):
        return "", "", ""
    chat = [m for m in item.get("chat") or [] if isinstance(m, dict)] if isinstance(item, dict) else []
    trigger, kind_found, user_text = -1, "", ""
    for i, m in enumerate(chat):
        if m.get("role") == "human" and isinstance(m.get("content"), str):
            kind, text = classify_human(m["content"])
            if kind in TRIGGERS:
                trigger, kind_found, user_text = i, kind, (text if kind == "user" else "")
    reply = ""
    for m in chat[trigger + 1:]:
        c = m.get("content") if isinstance(m.get("content"), str) else ""
        if m.get("role") == "bot" and c.strip() and not c.startswith(BOILERPLATE_BOT):
            reply = c
    return kind_found, user_text, reply


# ---------------------------------------------------------------- 工作区映射

def _variants(path: str) -> list[str]:
    path = path.rstrip("\\/")
    lowered = path[:1].lower() + path[1:] if path else path
    out = []
    for base in (path, lowered):
        for form in (base, base.replace("/", "\\"), base.replace("\\", "/")):
            if form not in out:
                out.append(form)
    return out


def workspace_map(user_dir: Path) -> dict[str, str]:
    """工作区哈希 -> 真实路径。"""
    paths: set[str] = set()
    sessions_root = agent_root(user_dir) / "workspace-sessions"
    if sessions_root.is_dir():
        for folder in sessions_root.iterdir():
            try:
                paths.add(base64.urlsafe_b64decode(folder.name.replace("_", "=")).decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                pass
            index = folder / "sessions.json"
            if index.is_file():
                try:
                    for entry in json.loads(index.read_text(encoding="utf-8")):
                        if isinstance(entry, dict) and entry.get("workspaceDirectory"):
                            paths.add(entry["workspaceDirectory"])
                except (OSError, ValueError):
                    pass
    storage = user_dir / "workspaceStorage"
    if storage.is_dir():
        for meta in storage.glob("*/workspace.json"):
            try:
                folder = json.loads(meta.read_text(encoding="utf-8")).get("folder", "")
            except (OSError, ValueError):
                continue
            real = yc.uri_to_path(folder)
            if real:
                paths.add(real)
    mapping: dict[str, str] = {}
    for path in paths:
        for variant in _variants(path):
            mapping.setdefault(hashlib.sha256(variant.encode("utf-8")).hexdigest()[:32], yc.norm_path(path) or path)
    return mapping


def _workspace_from_steering(item: dict[str, Any]) -> str | None:
    for entry in item.get("context") or []:
        if isinstance(entry, dict) and entry.get("type") == "steering" and entry.get("scope") == "workspace":
            m = re.match(r"file:///(.*?)/\.kiro/steering/", str(entry.get("id") or ""))
            if m:
                return yc.norm_path(urllib.parse.unquote(m.group(1)))
    return None


def probe(ctx: yc.Context) -> dict[str, Any]:
    found, reasons, size, files = [], [], 0, 0
    for user in user_dirs(ctx):
        root = agent_root(user)
        if not root.is_dir():
            reasons.append(f"{root} 不存在")
            continue
        n, b = yc.dir_size(root, ("*.chat",))
        found.append(str(root))
        files += n
        size += b
    return {"locations": found, "files": files, "bytes": size,
            "reason": None if found else "；".join(reasons) or "没有默认位置"}


# ---------------------------------------------------------------- 主流程

def _peek(path: Path) -> dict[str, Any] | None:
    """只读文件头尾取 executionId 与起止时间，不解析整个快照。"""
    try:
        size = path.stat().st_size
        with open(path, "rb") as fh:
            head = fh.read(4096).decode("utf-8", "replace")
            fh.seek(max(0, size - 2048))
            tail = fh.read(2048).decode("utf-8", "replace")
    except OSError:
        return None
    m = _EXEC_ID.search(head)
    s, e = _START.search(tail), _END.search(tail)
    return {"exec": m.group(1) if m else str(path), "size": size,
            "start": int(s.group(1)) if s else None, "end": int(e.group(1)) if e else None,
            "mtime": path.stat().st_mtime}


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    for user in user_dirs(ctx):
        root = agent_root(user)
        if not root.is_dir():
            continue
        workspaces = workspace_map(user)
        runs: dict[str, dict[str, Any]] = {}
        for path in root.glob("**/*.chat"):
            info = _peek(path)
            if not info:
                continue
            run = runs.setdefault(info["exec"], {"files": 0, "start": None, "end": None, "best": None,
                                                 "best_size": -1, "mtime": 0.0, "ws_hash": path.parent.name})
            run["files"] += 1
            for field, pick in (("start", min), ("end", max)):
                if info[field]:
                    run[field] = info[field] if run[field] is None else pick(run[field], info[field])
            run["mtime"] = max(run["mtime"], info["mtime"])
            if info["size"] > run["best_size"]:
                run["best"], run["best_size"] = path, info["size"]
        groups: dict[tuple[str, str], list[tuple[Any, dict[str, Any]]]] = {}
        for exec_id, run in runs.items():
            start = yc.to_local(run["start"]) or yc.to_local(run["mtime"])
            if not start:
                continue
            groups.setdefault((start.date().isoformat(), run["ws_hash"]), []).append((start, run))
        for (day, ws_hash), items in sorted(groups.items()):
            items.sort(key=lambda x: x[0])
            cwd = workspaces.get(ws_hash)
            name = (cwd or "").rsplit("/", 1)[-1] or "workspace"
            s = yc.Session(NAME, f"{day}-{name}-{ws_hash[:6]}", [str(r["best"]) for _, r in items])
            s.cwd = cwd
            s.extra["executions"] = len(items)
            for start, run in items:
                s.widen(start)
                s.widen(yc.to_local(run["end"]))
            if light:
                s.content = "full"
                yield s
                continue
            has_user = has_ai = False
            for start, run in items:
                kind, user_text, reply = kiro_turn(run["best"])
                if not s.cwd and kind:
                    try:
                        item = json.loads(Path(run["best"]).read_text(encoding="utf-8", errors="replace"))
                        s.cwd = _workspace_from_steering(item)
                    except (OSError, ValueError):
                        pass
                if user_text:
                    s.user(user_text, start)
                    has_user = True
                elif reply:
                    s.note(f"【自动执行 {start.strftime('%m-%d %H:%M')}】（spec 任务、钩子或续跑，无用户输入）")
                if reply:
                    s.ai(reply, start)
                    has_ai = True
            s.content = "full" if (has_user and has_ai) else "prompts_only" if has_user else "none"
            yield s
