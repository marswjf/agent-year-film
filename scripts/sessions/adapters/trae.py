"""Trae 适配器（含国内版 Trae CN）。

数据位置：<应用数据>/Trae CN 与 <应用数据>/Trae
  Windows  %APPDATA%\\Trae CN、%APPDATA%\\Trae    macOS  ~/Library/Application Support/...
  Linux    ~/.config/...（macOS 与 Linux 路径未在这两个平台验证）

聊天正文：ModularData/ai-agent/database.db 是加密数据库（文件头不是 SQLite 标准头，字节熵接近 8），
本适配器不尝试解密，也不读取任何键名含 auth、credential、token、cookie 的数据。
时间骨架：ModularData/ai-agent/snapshot/<容器>/v2/.git/logs/refs/heads/<分支> 是检查点仓库的日志，
每个分支视为一个会话，每个 before-chat-turn 提交算一轮用户请求，正文等级为 none。
工作目录：workspaceStorage/*/workspace.json 的文件夹，经 state.vscdb 的 ChatStore 里记录的轮次编号对应。
"""
from __future__ import annotations

import json
import re
import sqlite3
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "trae"
LABEL = yc.LABELS[NAME]

_LOG_LINE = re.compile(r">\s+(\d{9,11})\s+[+-]\d{4}\t(.*)$")
_TURN_COMMIT = re.compile(r"commit: before-chat-turn-([0-9a-f]{24})$")


def product_dirs(ctx: yc.Context) -> list[Path]:
    base = yc.app_data_dir()
    return ctx.roots(NAME, [base / "Trae CN", base / "Trae"])


def _db_state(root: Path) -> str | None:
    db = root / "ModularData" / "ai-agent" / "database.db"
    if not db.is_file():
        return None
    try:
        with open(db, "rb") as fh:
            head = fh.read(16)
    except OSError:
        return None
    if head.startswith(b"SQLite format 3"):
        return "聊天库 database.db 是标准 SQLite 文件，但本技能尚未支持解析其表结构，只给时间骨架"
    return "聊天库 database.db 已加密（文件头不是 SQLite 标准头），无法读取正文，只给时间骨架"


def probe(ctx: yc.Context) -> dict[str, Any]:
    found, reasons, size, files = [], [], 0, 0
    for root in product_dirs(ctx):
        snap = root / "ModularData" / "ai-agent" / "snapshot"
        if not root.is_dir():
            reasons.append(f"{root} 不存在")
            continue
        found.append(str(root))
        if snap.is_dir():
            for log in snap.glob("*/v2/.git/logs/refs/heads/*"):
                files += 1
                size += log.stat().st_size
        else:
            reasons.append(f"{snap} 不存在")
        state = _db_state(root)
        if state:
            ctx.note(NAME, state)
    return {"locations": found, "files": files, "bytes": size,
            "reason": None if found else "；".join(reasons) or "没有默认位置"}


def _turn_workspaces(root: Path, ctx: yc.Context) -> dict[str, str]:
    """轮次编号 -> 工作区文件夹。"""
    mapping: dict[str, str] = {}
    storage = root / "User" / "workspaceStorage"
    if not storage.is_dir():
        return mapping
    for folder in sorted(storage.iterdir()):
        meta, dbfile = folder / "workspace.json", folder / "state.vscdb"
        if not (meta.is_file() and dbfile.is_file()):
            continue
        try:
            cwd = yc.uri_to_path(json.loads(meta.read_text(encoding="utf-8")).get("folder"))
            conn = yc.open_sqlite_ro(dbfile, ctx, "trae")
        except (OSError, ValueError, sqlite3.Error):
            continue
        try:
            row = conn.execute("SELECT value FROM ItemTable WHERE key='ChatStore'").fetchone()
            heights = ((json.loads(row[0]).get("state") or {}).get("turnsHeight") or {}) if row else {}
        except (sqlite3.Error, ValueError, TypeError, AttributeError):
            heights = {}
        finally:
            conn.close()
        if cwd:
            for key in heights:
                mapping.setdefault(str(key).split("-", 1)[0], cwd)
    return mapping


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    for root in product_dirs(ctx):
        snap = root / "ModularData" / "ai-agent" / "snapshot"
        if not snap.is_dir():
            continue
        state = _db_state(root)
        if state:
            ctx.note(NAME, state)
        turn_cwd = _turn_workspaces(root, ctx)
        for container in sorted(snap.iterdir()):
            heads = container / "v2" / ".git" / "logs" / "refs" / "heads"
            if not heads.is_dir():
                continue
            for log in sorted(heads.iterdir()):
                try:
                    lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
                except OSError:
                    continue
                stamps: list[int] = []
                turns: list[tuple[str, int]] = []
                for line in lines:
                    m = _LOG_LINE.search(line)
                    if not m:
                        continue
                    stamps.append(int(m.group(1)))
                    t = _TURN_COMMIT.search(m.group(2).strip())
                    if t:
                        turns.append((t.group(1), int(m.group(1))))
                if not turns:
                    continue        # 没有任何用户轮次的空分支
                s = yc.Session(NAME, f"{root.name.replace(' ', '-')}-{container.name[:8]}-{log.name}", str(log))
                for ts in stamps:
                    s.widen(ts)
                unique: dict[str, int] = {}
                for turn_id, ts in turns:
                    unique.setdefault(turn_id, ts)
                s.n_user_hint = len(unique)
                s.extra["input_times"] = [yc.to_local(ts) for ts in unique.values()]
                votes = Counter(turn_cwd[t] for t in unique if t in turn_cwd)
                s.cwd = votes.most_common(1)[0][0] if votes else None
                s.content = "none"
                s.extra["note"] = "只有时间与轮数，没有对话正文"
                yield s
