"""Codex 适配器。

数据位置（三个平台相同）：<Codex 目录>/sessions/**/*.jsonl 与 <Codex 目录>/archived_sessions/*.jsonl，
目录默认 ~/.codex，环境变量 CODEX_HOME 可改；线程标题在 session_index.jsonl。
较新的版本会把旧会话压缩成 *.jsonl.zst：Python 3.14 以上用标准库 compression.zstd 读取，
更早的版本需要 zstandard 模块，没有时跳过并在盘点里写明数量。

会话划分：以 session_meta 里的 session_id（缺失时用 id）为一个会话。一个会话可能分成多个分页文件，
也可能带子线程（审查线程、子代理）；子线程的 session_id 指向根会话，其“用户消息”是上级下达的任务，
所以只取根线程的对话，子线程只并入时间范围与 Token。
"""
from __future__ import annotations

import io
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import yfcommon as yc  # noqa: E402

NAME = "codex"
LABEL = yc.LABELS[NAME]

SYSTEM_PREFIXES = (
    "<environment_context", "<turn_aborted", "<recommended_plugins", "<external_codex_apps", "<task-notification",
    "<local-command", "<bash-input", "<bash-stdout", "<bash-stderr", "<system-reminder", "<codex_internal_context",
    "<in-app-browser-context", "<skill", "<user_instructions", "<permissions", "<collaboration_mode",
    "<subagent_notification", "<user_action", "<ide_", "<open_tabs", "# AGENTS.md instructions",
    "The following is the Codex agent history", "This session is being continued", "[Request interrupted by user",
    "Caveat: The messages below were generated",
)
_WRAPPED_TAG = re.compile(r"^<([a-z][a-z0-9_\-]*)[ >].*</\1>\s*$", re.S)
_CMD_NAME = re.compile(r"<command-name>\s*/?([^<\s]+)\s*</command-name>")
_CMD_ARGS = re.compile(r"<command-args>(.*?)</command-args>", re.S)
_SKILL_MENTION = re.compile(r"\[\$([\w\-:.]+)\]\([^)]*\)")
_ANSWER = re.compile(r'"answer"\s*:\s*"((?:[^"\\]|\\.)*)"')
_REQUEST_MARK = "## My request for Codex:"
_LINE_HEAD = re.compile(r'\{"timestamp":"([^"]*)",(?:"ordinal":(\d+),)?"type":"(\w+)","payload":\{"type":"(\w+)"')
_SKIP_TOP = {"compacted", "world_state", "token_usage_record", "inter_agent_communication_metadata"}
_SKIP_RESPONSE = {"reasoning", "magpie_reasoning", "configuration_update", "additional_tools", "compaction",
                  "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output",
                  "tool_search_output", "tool_search_call", "web_search_call", "local_shell_call"}
_KEEP_EVENT = {"token_count", "item_completed", "user_message", "agent_message"}
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def codex_homes(ctx: yc.Context) -> list[Path]:
    default = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    return ctx.roots(NAME, [default])


def _parts_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    return "".join(str(p.get("text") or "") for p in content if isinstance(p, dict))


def user_text(text: str) -> str | None:
    """判断一条“用户消息”是否真实输入；返回应保留的文字，不是则返回 None。"""
    s = (text or "").strip()
    if not s:
        return None
    if s.startswith(("<command-message>", "<command-name>")):
        name = _CMD_NAME.search(s)
        args = _CMD_ARGS.search(s)
        body = (args.group(1) if args else "").strip()
        return f"/{name.group(1)} {body}".strip() if (name and body) else None
    if s.startswith("<send_user_message_question_reply>"):
        answers = [a for a in _ANSWER.findall(s) if a]
        return "；".join(answers) if answers else None
    if s.startswith(SYSTEM_PREFIXES):
        return None
    if s.startswith("<") and _WRAPPED_TAG.match(s):
        return None
    if s.startswith("# ") and _REQUEST_MARK in s[:20000]:
        s = s.split(_REQUEST_MARK, 1)[1].strip()
    s = _SKILL_MENTION.sub("", s).strip()
    return s or None


# ---------------------------------------------------------------- 文件读取

def _zstd_reader():
    try:
        from compression import zstd  # Python 3.14+
        return lambda fh: zstd.ZstdFile(fh)
    except ImportError:
        pass
    try:
        import zstandard
        return lambda fh: zstandard.ZstdDecompressor().stream_reader(fh)
    except ImportError:
        return None


def _lines(path: Path) -> Iterator[str]:
    if path.suffix == ".zst":
        opener = _zstd_reader()
        if opener is None:
            return
        with open(path, "rb") as fh, opener(fh) as reader:
            yield from io.TextIOWrapper(reader, encoding="utf-8", errors="replace")
    else:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            yield from fh


def _list_files(ctx: yc.Context) -> list[Path]:
    files: list[Path] = []
    zst: list[Path] = []
    for home in codex_homes(ctx):
        for sub in ("sessions", "archived_sessions"):
            root = home / sub
            if root.is_dir():
                files += list(root.glob("**/*.jsonl"))
                zst += list(root.glob("**/*.jsonl.zst"))
    names = {f.name for f in files}
    extra = [z for z in zst if z.name[:-4] not in names]
    if extra and _zstd_reader() is None:
        ctx.note(NAME, f"{len(extra)} 个 .jsonl.zst 压缩会话未读取：需要 Python 3.14 以上，或安装 zstandard 模块")
        extra = []
    return sorted(files + extra, key=lambda f: (f.name, str(f)))


def _titles(ctx: yc.Context) -> dict[str, str]:
    out: dict[str, str] = {}
    for home in codex_homes(ctx):
        path = home / "session_index.jsonl"
        if path.is_file():
            for rec in yc.read_jsonl(path):
                if rec.get("id") and rec.get("thread_name"):
                    out[str(rec["id"])] = str(rec["thread_name"])
    return out


def _imports(ctx: yc.Context) -> dict[str, str | None]:
    """Codex 桌面版从 Claude Code 导入的会话：线程 ID -> 原 Claude 会话 ID。
    导入副本里的时间是导入时刻，不是对话真实发生的时间。"""
    out: dict[str, str | None] = {}
    for home in codex_homes(ctx):
        path = home / "external_agent_session_imports.json"
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for rec in data.get("records") or [] if isinstance(data, dict) else []:
            if isinstance(rec, dict) and rec.get("imported_thread_id"):
                stem = Path(str(rec.get("source_path") or "").replace("\\", "/")).stem
                out[str(rec["imported_thread_id"])] = stem if _UUID.match(stem) else None
    return out


def probe(ctx: yc.Context) -> dict[str, Any]:
    found, reasons, size, files = [], [], 0, 0
    for home in codex_homes(ctx):
        for sub in ("sessions", "archived_sessions"):
            root = home / sub
            if root.is_dir():
                n, b = yc.dir_size(root, ("*.jsonl", "*.jsonl.zst"))
                found.append(str(root))
                files += n
                size += b
            else:
                reasons.append(f"{root} 不存在")
    return {"locations": found, "files": files, "bytes": size,
            "reason": None if found else "；".join(reasons) or "没有默认位置"}


# ---------------------------------------------------------------- 会话聚合

class _Group:
    def __init__(self, sid: str) -> None:
        self.sid = sid
        self.session = yc.Session(NAME, sid, [])
        self.events: list[tuple[str, str, str]] = []      # (时间戳, 角色, 文本)，来自事件
        self.fallback: list[tuple[str, str, str]] = []    # 来自 response_item 的消息
        self.token_keys: set[tuple[Any, Any]] = set()
        self.tokens = 0
        self.has_tokens = False
        self.cwd: str | None = None
        self.fallback_cwd: str | None = None
        self.root_files = 0
        self.imported = False
        self.imported_from: str | None = None


def _scan(path: Path, groups: dict[str, _Group], imports: dict[str, str | None]) -> None:
    g: _Group | None = None
    is_child = False
    for line in _lines(path):
        line = line.strip()
        if not line:
            continue
        head = _LINE_HEAD.match(line)
        if head:
            stamp, _ord, rtype, ptype = head.groups()
            if g is not None:
                g.session.widen(stamp)
            if rtype in _SKIP_TOP:
                continue
            if rtype == "response_item" and ptype in _SKIP_RESPONSE:
                continue
            if rtype == "event_msg" and ptype not in _KEEP_EVENT:
                continue
            if rtype == "event_msg" and ptype == "item_completed" and \
                    '"item":{"type":"UserMessage"' not in line[:400] and '"item":{"type":"AgentMessage"' not in line[:400]:
                if '"item":{' in line[:400]:
                    continue
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if not isinstance(item, dict):
            continue
        rtype = item.get("type")
        payload = item.get("payload")
        if not isinstance(payload, dict):
            continue
        ptype = payload.get("type")
        stamp = str(item.get("timestamp") or "")

        if rtype == "session_meta":
            if g is None:
                mid = str(payload.get("id") or "")
                sid = str(payload.get("session_id") or mid)
                if not sid:
                    return
                g = groups.setdefault(sid, _Group(sid))
                is_child = bool(mid) and mid != sid
                g.session.refs.append(str(path).replace("\\", "/"))
                g.session.widen(stamp)
                g.session.widen(payload.get("timestamp"))
                if mid in imports:
                    g.imported, g.imported_from = True, imports[mid]
                if not is_child:
                    g.root_files += 1
                    if g.cwd is None and payload.get("cwd"):
                        g.cwd = yc.norm_path(payload["cwd"])
            continue
        if g is None:
            continue
        g.session.widen(stamp)

        if rtype == "turn_context":
            if g.fallback_cwd is None and payload.get("cwd"):
                g.fallback_cwd = yc.norm_path(payload["cwd"])
            if payload.get("model") and not is_child:
                g.session.models[str(payload["model"])] = g.session.models.get(str(payload["model"]), 0) + 1
            continue

        if rtype == "event_msg":
            if ptype == "token_count":
                usage = (payload.get("info") or {}).get("last_token_usage") or {}
                if usage:
                    key = (item.get("ordinal"), stamp)
                    if key not in g.token_keys:
                        g.token_keys.add(key)
                        g.has_tokens = True
                        g.tokens += int(usage.get("total_tokens") or
                                        (int(usage.get("input_tokens") or 0) + int(usage.get("output_tokens") or 0)))
            elif is_child:
                continue
            elif ptype == "user_message":
                g.events.append((stamp, "user", str(payload.get("message") or "")))
            elif ptype == "agent_message":
                g.events.append((stamp, "ai", str(payload.get("message") or "")))
            elif ptype == "item_completed":
                inner = payload.get("item") or {}
                text = _parts_text(inner.get("content"))
                if inner.get("type") == "UserMessage":
                    g.events.append((stamp, "user", text))
                elif inner.get("type") == "AgentMessage":
                    g.events.append((stamp, "ai", text))
            continue

        if rtype == "response_item" and ptype == "message" and not is_child:
            role = payload.get("role")
            if role in ("user", "assistant"):
                g.fallback.append((stamp, "user" if role == "user" else "ai", _parts_text(payload.get("content"))))


def _light_file(path: Path) -> dict[str, Any] | None:
    """不解析全文：读首行 session_meta 与末尾时间戳。"""
    try:
        head, tail = yc.head_tail(path, 32768, 65536)
    except OSError:
        return None
    first = head.split("\n", 1)[0]
    try:
        meta = json.loads(first)
    except ValueError:
        return None
    payload = meta.get("payload") if isinstance(meta, dict) else None
    if not isinstance(payload, dict) or meta.get("type") != "session_meta":
        return None
    stamps = re.findall(r'"timestamp":"([^"]+)"', tail)
    return {"sid": str(payload.get("session_id") or payload.get("id") or ""), "mid": str(payload.get("id") or ""),
            "child": bool(payload.get("id")) and str(payload.get("id")) != str(payload.get("session_id") or payload.get("id")),
            "cwd": yc.norm_path(payload.get("cwd")), "start": meta.get("timestamp") or payload.get("timestamp"),
            "end": stamps[-1] if stamps else None}


def iter_sessions(ctx: yc.Context, light: bool = False) -> Iterator[yc.Session]:
    titles = _titles(ctx)
    files = _list_files(ctx)
    imports = _imports(ctx)
    claude_ids: set[str] | None = None
    groups: dict[str, _Group] = {}
    if light:
        for path in files:
            if path.suffix == ".zst":
                ctx.note(NAME, "盘点模式不读 .jsonl.zst 压缩会话，会话数偏少；以 extract.py 的结果为准")
                continue
            info = _light_file(path)
            if not info or not info["sid"]:
                continue
            g = groups.setdefault(info["sid"], _Group(info["sid"]))
            g.session.refs.append(str(path))
            g.session.widen(info["start"])
            g.session.widen(info["end"])
            if info["mid"] in imports:
                g.imported, g.imported_from = True, imports[info["mid"]]
            if not info["child"]:
                g.cwd = g.cwd or info["cwd"]
                g.root_files += 1
    else:
        for path in files:
            _scan(path, groups, imports)
    rows = []
    for g in groups.values():
        s = g.session
        if g.root_files == 0 or not s.start:
            continue            # 只有子线程、没有根线程的残留
        if g.imported:
            if claude_ids is None:
                from adapters import claude
                claude_ids = claude.known_ids(ctx)
            if g.imported_from in claude_ids:
                ctx.note(NAME, "从 Claude Code 导入的会话，原会话还在时只算原会话，不重复统计")
                continue
            s.extra["time_unreliable"] = True
            s.extra["note"] = "从 Claude Code 导入的副本，时间是导入时刻，不放上时间线"
        s.native_id = g.sid
        s.id = yc.safe_id(g.sid)
        s.title = titles.get(g.sid)
        s.cwd = g.cwd or g.fallback_cwd
        s.tokens = g.tokens if g.has_tokens else None
        if light:
            s.content = "full"
        else:
            events = g.events or g.fallback
            has_user = has_ai = False
            recent: list[tuple[str, str]] = []     # 同一条消息可能以事件和响应两种形式各记一次
            for stamp, role, text in sorted(events, key=lambda e: e[0]):
                if (role, text) in recent:
                    continue
                recent = (recent + [(role, text)])[-3:]
                if role == "user":
                    cleaned = user_text(text)
                    if cleaned:
                        s.user(cleaned, stamp)
                        has_user = True
                elif text.strip():
                    s.ai(text, stamp)
                    has_ai = True
            s.content = "full" if (has_user and has_ai) else "prompts_only" if has_user else "none"
        rows.append(s)
    rows.sort(key=lambda s: (s.start, s.id))
    yield from rows
