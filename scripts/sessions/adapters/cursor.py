"""Cursor 适配器。

数据位置：<应用数据>/Cursor/User
  Windows  %APPDATA%\\Cursor\\User        macOS  ~/Library/Application Support/Cursor/User
  Linux    ~/.config/Cursor/User（macOS 与 Linux 路径未在这两个平台验证）
  globalStorage/state.vscdb 的 cursorDiskKV 表：
      composerData:<composerId>              会话元数据（标题、创建与更新时间、模型）
      bubbleId:<composerId>:<bubbleId>       消息，type 1 为用户、type 2 为助手
  workspaceStorage/*/workspace.json 与 state.vscdb 的 composer.composerData：把会话对应到工作目录。
一个 Composer 是一个会话；没有任何消息的空草稿不输出。Token 取 bubble 的 tokenCount（输入加输出），
同一个 usageUuid 只保留最大的一条。数据库只读打开。
"""
from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "cursor"
LABEL = yc.LABELS[NAME]


def user_dirs(ctx: yc.Context) -> list[Path]:
    return ctx.roots(NAME, [yc.app_data_dir() / "Cursor" / "User"])


def global_db(user: Path) -> Path:
    return user / "globalStorage" / "state.vscdb"


def probe(ctx: yc.Context) -> dict[str, Any]:
    found, reasons, size = [], [], 0
    for user in user_dirs(ctx):
        db = global_db(user)
        if db.is_file():
            found.append(str(db))
            size += db.stat().st_size
        else:
            reasons.append(f"{db} 不存在")
    return {"locations": found, "files": len(found), "bytes": size,
            "reason": None if found else "；".join(reasons) or "没有默认位置"}


def workspace_map(user: Path, ctx: yc.Context) -> dict[str, str]:
    """composerId -> 工作区文件夹。"""
    mapping: dict[str, str] = {}
    storage = user / "workspaceStorage"
    if not storage.is_dir():
        return mapping
    for folder in sorted(storage.iterdir()):
        meta, dbfile = folder / "workspace.json", folder / "state.vscdb"
        if not (meta.is_file() and dbfile.is_file()):
            continue
        try:
            cwd = yc.uri_to_path(json.loads(meta.read_text(encoding="utf-8")).get("folder"))
            conn = yc.open_sqlite_ro(dbfile, ctx, "cursor")
        except (OSError, ValueError, sqlite3.Error):
            continue
        try:
            row = conn.execute("SELECT value FROM ItemTable WHERE key='composer.composerData'").fetchone()
            data = json.loads(row[0]) if row else {}
        except (sqlite3.Error, ValueError, TypeError):
            data = {}
        finally:
            conn.close()
        if cwd:
            for item in data.get("allComposers") or []:
                if isinstance(item, dict) and item.get("composerId"):
                    mapping.setdefault(str(item["composerId"]), cwd)
    return mapping


def _bubbles(conn: sqlite3.Connection, cid: str) -> list[dict[str, Any]]:
    prefix = f"bubbleId:{cid}:"
    out = []
    for (value,) in conn.execute("SELECT value FROM cursorDiskKV WHERE key >= ? AND key < ?",
                                 (prefix, prefix[:-1] + ";")):
        try:
            item = json.loads(value)
        except (ValueError, TypeError):
            continue
        if isinstance(item, dict):
            out.append(item)
    out.sort(key=lambda b: str(b.get("createdAt") or ""))
    return out


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    for user in user_dirs(ctx):
        db = global_db(user)
        if not db.is_file():
            continue
        try:
            conn = yc.open_sqlite_ro(db, ctx, "cursor")
        except sqlite3.Error as exc:
            ctx.note(NAME, f"数据库无法打开：{exc}")
            continue
        cwd_by = workspace_map(user, ctx)
        try:
            composers: dict[str, dict[str, Any]] = {}
            for key, value in conn.execute("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'"):
                try:
                    obj = json.loads(value)
                except (ValueError, TypeError):
                    continue
                if isinstance(obj, dict):
                    composers[str(key).split(":", 1)[1]] = obj
            for cid, comp in composers.items():
                headers = comp.get("fullConversationHeadersOnly") or []
                if not headers and not comp.get("totalLinesAdded"):
                    continue        # 空草稿
                s = yc.Session(NAME, cid, f"{db}#composerData:{cid}")
                s.title = str(comp["name"]) if comp.get("name") else None
                s.cwd = cwd_by.get(cid)
                s.widen(comp.get("createdAt"))
                s.widen(comp.get("lastUpdatedAt"))
                if light:
                    s.content = "full" if headers else "none"
                    yield s
                    continue
                has_user = has_ai = False
                usage: dict[str, int] = {}
                for b in _bubbles(conn, cid):
                    when = b.get("createdAt")
                    s.widen(when)
                    text = b.get("text").strip() if isinstance(b.get("text"), str) else ""
                    if not s.cwd:
                        for uri in b.get("workspaceUris") or []:
                            s.cwd = yc.uri_to_path(uri)
                            if s.cwd:
                                break
                    if b.get("type") == 1 and text:
                        s.user(text, when)
                        has_user = True
                    elif b.get("type") == 2 and text:
                        s.ai(text, when)
                        has_ai = True
                        info = b.get("modelInfo") if isinstance(b.get("modelInfo"), dict) else {}
                        if info.get("modelName"):
                            s.models[str(info["modelName"])] = s.models.get(str(info["modelName"]), 0) + 1
                    counts = b.get("tokenCount") if isinstance(b.get("tokenCount"), dict) else {}
                    n = int(counts.get("inputTokens") or 0) + int(counts.get("outputTokens") or 0)
                    if n:
                        uid = str(b.get("usageUuid") or b.get("bubbleId") or len(usage))
                        usage[uid] = max(usage.get(uid, 0), n)
                if usage:
                    s.tokens = sum(usage.values())
                s.content = "full" if (has_user and has_ai) else "prompts_only" if has_user else "none"
                yield s
        finally:
            conn.close()
