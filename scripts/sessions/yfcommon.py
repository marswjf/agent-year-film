"""会话管线的公共约定：平台目录、时区、会话对象、文件读写、命令行公共参数。

所有适配器（adapters/*.py）提供：
    NAME / LABEL                工具标识与显示名
    probe(ctx) -> dict          只看文件系统：位置、体积、没找到的原因
    iter_sessions(ctx, light)   逐个产出 Session；light=True 时只取时间与数量，不解析正文
Session.turns 是清洗前的对话轮次 [(角色, 时间, 文本)]，角色为 user / ai / note。
清洗成 corpus 的规则在 textutil.py。

整个管线只读：不写回任何会话文件或客户端数据库。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import platform
import re
import shutil
import sqlite3
import sys
import urllib.parse
from pathlib import Path
from typing import Any, Iterable, Iterator

# ---------------------------------------------------------------- 工具清单

TOOLS = ("claude-code", "codex", "kiro", "antigravity", "antigravity-cli", "cursor", "trae")
LABELS = {
    "claude-code": "Claude Code",
    "codex": "Codex",
    "kiro": "Kiro",
    "antigravity": "Antigravity",
    "antigravity-cli": "Antigravity 命令行版",
    "cursor": "Cursor",
    "trae": "Trae",
}
ALIASES = {
    "claude": ["claude-code"], "claude-code": ["claude-code"], "claudecode": ["claude-code"],
    "codex": ["codex"], "kiro": ["kiro"], "cursor": ["cursor"], "trae": ["trae"],
    "antigravity": ["antigravity", "antigravity-cli"], "gemini": ["antigravity", "antigravity-cli"],
    "antigravity-cli": ["antigravity-cli"], "agy": ["antigravity-cli"],
}
# 正文等级：full 用户输入与助手回复都有；prompts_only 只有用户输入；
# summary 只有标题或工件摘要；none 只有时间骨架
CONTENT_LEVELS = ("full", "prompts_only", "summary", "none")
LEVEL_TEXT = {
    "full": "完整对话", "prompts_only": "仅用户输入", "summary": "仅标题与摘要", "none": "仅时间骨架",
}


def parse_tools(spec: str | None) -> list[str]:
    """把 --tools 参数（逗号分隔，可用别名）解析成工具标识列表；空表示全部。"""
    if not spec or spec.strip().lower() in ("all", "全部"):
        return list(TOOLS)
    out: list[str] = []
    for part in spec.split(","):
        key = part.strip().lower()
        if not key:
            continue
        if key not in ALIASES:
            raise SystemExit(f"未知的工具名：{part}。可用：{', '.join(sorted(ALIASES))}")
        for name in ALIASES[key]:
            if name not in out:
                out.append(name)
    return out


# ---------------------------------------------------------------- 时区与时间

_TZ: dt.tzinfo | None = None   # None 表示使用本机时区


def parse_tz(spec: str | None) -> dt.tzinfo | None:
    """本机时区（spec 为空或 local）、固定偏移（+08:00、UTC+8）或 IANA 名称（Asia/Shanghai）。"""
    if not spec or spec.strip().lower() in ("local", "本机"):
        return None
    text = spec.strip()
    m = re.fullmatch(r"(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?", text, re.I)
    if m:
        delta = dt.timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0))
        return dt.timezone(delta if m.group(1) == "+" else -delta)
    if text.upper() in ("UTC", "Z", "GMT"):
        return dt.timezone.utc
    try:
        import zoneinfo
        return zoneinfo.ZoneInfo(text)
    except Exception as exc:  # 缺少 tzdata 或名称错误
        raise SystemExit(f"无法识别时区 {spec!r}：{exc}。可写 +08:00 或 Asia/Shanghai（Windows 需安装 tzdata）") from exc


def set_tz(spec: str | None) -> None:
    global _TZ
    _TZ = parse_tz(spec)


def tz_label() -> str:
    now = dt.datetime.now(dt.timezone.utc).astimezone(_TZ)
    offset = now.strftime("%z")
    utc = f"UTC{offset[:3]}:{offset[3:]}"
    name = getattr(_TZ, "key", None) or (now.tzname() if _TZ is None else "")
    return f"{name} ({utc})" if name and name != utc else utc


def to_local(value: Any) -> dt.datetime | None:
    """ISO 字符串、秒或毫秒时间戳、datetime 一律转成目标时区的带偏移时间；无法识别返回 None。"""
    if value in (None, ""):
        return None
    try:
        if isinstance(value, dt.datetime):
            parsed = value
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=dt.timezone.utc)
            return parsed.astimezone(_TZ)
        if isinstance(value, (int, float)):
            if value <= 0:
                return None
            seconds = value / 1000 if value > 1e11 else value
            return dt.datetime.fromtimestamp(seconds, dt.timezone.utc).astimezone(_TZ)
        text = str(value).strip()
        if text.isdigit():
            return to_local(int(text))
        text = re.sub(r"(\.\d{6})\d+", r"\1", text.replace("Z", "+00:00"))      # 旧版 Python 不认超过 6 位的小数秒
        text = re.sub(r"(\.\d{1,5})(?=[+-]|$)", lambda m: m.group(1).ljust(7, "0"), text)
        parsed = dt.datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(_TZ)
    except (ValueError, OSError, OverflowError):
        return None


def iso(value: dt.datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") if value else None


def parse_day(text: str | None) -> str | None:
    """校验 YYYY-MM-DD，返回原串；空返回 None。"""
    if not text:
        return None
    try:
        dt.date.fromisoformat(text)
    except ValueError as exc:
        raise SystemExit(f"日期格式应为 YYYY-MM-DD：{text}") from exc
    return text


# ---------------------------------------------------------------- 平台目录

def platform_name() -> str:
    s = platform.system().lower()
    return {"windows": "windows", "darwin": "macos"}.get(s, "linux" if s == "linux" else s)


def app_data_dir() -> Path:
    """编辑器类应用（Kiro、Cursor、Trae）的用户数据根目录。"""
    home = Path.home()
    system = platform_name()
    if system == "windows":
        return Path(os.environ.get("APPDATA") or home / "AppData" / "Roaming")
    if system == "macos":
        return home / "Library" / "Application Support"
    return Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")


class Context:
    """一次运行的共享环境：工作目录、路径覆盖、说明收集。"""

    def __init__(self, work: Path, overrides: dict[str, list[Path]] | None = None) -> None:
        self.work = work
        self.tmp = work / "tmp"
        self.overrides = overrides or {}
        self.notes: dict[str, list[str]] = {}

    def note(self, tool: str, message: str) -> None:
        bucket = self.notes.setdefault(tool, [])
        if message not in bucket:
            bucket.append(message)

    def roots(self, tool: str, defaults: Iterable[Path]) -> list[Path]:
        """命令行 --path、环境变量 YEAR_FILM_PATH_<TOOL> 优先，否则取平台默认位置。"""
        if tool in self.overrides:
            return list(self.overrides[tool])
        env = os.environ.get("YEAR_FILM_PATH_" + tool.upper().replace("-", "_"))
        if env:
            return [Path(p) for p in env.split(os.pathsep) if p]
        return list(defaults)


def parse_path_overrides(items: list[str] | None) -> dict[str, list[Path]]:
    """--path 工具=目录（可重复；同一工具可写多次）。"""
    out: dict[str, list[Path]] = {}
    for item in items or []:
        if "=" not in item:
            raise SystemExit(f"--path 需写成 工具=目录，收到：{item}")
        name, _, folder = item.partition("=")
        for tool in parse_tools(name):
            out.setdefault(tool, []).append(Path(folder).expanduser())
    return out


def add_common_args(ap: Any, work_required: bool = False) -> None:
    ap.add_argument("--work", default="./year-work", help="工作目录，所有产物写在里面（默认 ./year-work）")
    ap.add_argument("--tz", default=None, help="时区：local（默认，取本机）、+08:00、UTC-5 或 Asia/Shanghai")


def add_source_args(ap: Any) -> None:
    ap.add_argument("--tools", default="all",
                    help="限定来源，逗号分隔：claude、codex、kiro、antigravity（含命令行版）、"
                         "antigravity-cli、cursor、trae；默认全部")
    ap.add_argument("--path", action="append", metavar="工具=目录",
                    help="指定某个工具的数据位置，可重复。含义见 references/sources.md；"
                         "也可用环境变量 YEAR_FILM_PATH_<工具名>（如 YEAR_FILM_PATH_CLAUDE_CODE）")
    ap.add_argument("--since", default=None, help="起始日期 YYYY-MM-DD（含），按会话开始当天计")
    ap.add_argument("--until", default=None, help="截止日期 YYYY-MM-DD（含）")


def setup_console() -> None:
    """Windows 控制台默认编码不是 UTF-8：输出前统一改成 UTF-8，无法编码的字符替换而不报错。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


# ---------------------------------------------------------------- 路径与标识

def norm_path(path: Any) -> str | None:
    if not path:
        return None
    text = str(path).replace("\\", "/")
    if len(text) > 1:
        text = text.rstrip("/") or "/"
    return text


def uri_to_path(uri: Any) -> str | None:
    """file:///c%3A/x/y -> c:/x/y；file:///home/u/x -> /home/u/x；不是 file 地址返回 None。"""
    if not isinstance(uri, str) or not uri.startswith("file://"):
        return None
    rest = urllib.parse.unquote(uri[len("file://"):])
    if rest.startswith("/") and re.match(r"^/[A-Za-z]:", rest):
        rest = rest[1:]
    return norm_path(rest)


def project_of(cwd: str | None) -> str | None:
    """项目名取工作目录末级；目录是主目录、桌面、文档、下载、临时目录或盘符根时返回 None。"""
    path = norm_path(cwd)
    if not path:
        return None
    home = norm_path(Path.home()) or ""
    low = path.casefold()
    if low in (home.casefold(), "/", "~") or re.fullmatch(r"[a-z]:", low) or re.fullmatch(r"[a-z]:/?", low):
        return None
    name = path.rsplit("/", 1)[-1]
    if not name:
        return None
    if name.casefold() in GENERIC_DIRS and (low.startswith(home.casefold() + "/") or low.count("/") <= 3):
        return None
    return name


GENERIC_DIRS = {"desktop", "桌面", "documents", "文档", "downloads", "下载", "tmp", "temp", "users", "home",
                "onedrive", "appdata", "roaming", "local", "var", "usr", "opt", "mnt"}


def safe_id(native: str) -> str:
    """会话标识转成可作文件名的短串；含非常规字符时附带哈希，保证不同标识不重名。"""
    text = str(native)
    clean = re.sub(r"[^A-Za-z0-9._-]", "_", text)[:80]
    if clean != text:
        clean = f"{clean}-{hashlib.sha1(text.encode('utf-8', 'replace')).hexdigest()[:8]}"
    return clean or "unnamed"


def fmt_bytes(n: int | float) -> str:
    n = float(n)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TB"


def dir_size(path: Path, patterns: tuple[str, ...] = ("*",)) -> tuple[int, int]:
    """返回 (文件数, 字节数)。只统计匹配 patterns 的文件，忽略读不到的项。"""
    files = total = 0
    seen: set[str] = set()
    for pattern in patterns:
        try:
            for p in path.rglob(pattern):
                key = str(p)
                if key in seen:
                    continue
                seen.add(key)
                try:
                    if p.is_file():
                        files += 1
                        total += p.stat().st_size
                except OSError:
                    continue
        except OSError:
            continue
    return files, total


# ---------------------------------------------------------------- 会话对象

class Session:
    """适配器产出的会话。turns 在 extract 里清洗成 corpus。"""

    def __init__(self, tool: str, native_id: str, ref: str | list[str]) -> None:
        self.tool = tool
        self.native_id = str(native_id)
        self.id = safe_id(native_id)
        self.refs: list[str] = [ref] if isinstance(ref, str) else list(ref)
        self.start: dt.datetime | None = None
        self.end: dt.datetime | None = None
        self.cwd: str | None = None
        self.title: str | None = None
        self.tokens: int | None = None
        self.content = "none"
        self.turns: list[tuple[str, Any, str]] = []
        self.models: dict[str, int] = {}
        self.extra: dict[str, Any] = {}
        self.n_user_hint: int | None = None     # light 模式下没有 turns 时的用户输入数估计

    @property
    def key(self) -> str:
        return f"{self.tool}/{self.id}"

    def widen(self, when: Any) -> None:
        moment = when if isinstance(when, dt.datetime) else to_local(when)
        if not moment:
            return
        if self.start is None or moment < self.start:
            self.start = moment
        if self.end is None or moment > self.end:
            self.end = moment

    def user(self, text: str, when: Any = None) -> None:
        self.turns.append(("user", when, text))

    def ai(self, text: str, when: Any = None) -> None:
        self.turns.append(("ai", when, text))

    def note(self, text: str) -> None:
        self.turns.append(("note", None, text))


def in_range(session: Session, since: str | None, until: str | None) -> bool:
    if not (since or until):
        return True
    if not session.start:
        return False
    day = session.start.date().isoformat()
    return (not since or day >= since) and (not until or day <= until)


# ---------------------------------------------------------------- 读文件

def read_jsonl(path: Path) -> Iterator[dict[str, Any]]:
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            if isinstance(obj, dict):
                yield obj


def head_tail(path: Path, head_bytes: int = 65536, tail_bytes: int = 262144) -> tuple[str, str]:
    """读文件开头与结尾的文本片段（用于不解析全文时取首尾时间戳）。"""
    size = path.stat().st_size
    with open(path, "rb") as fh:
        head = fh.read(head_bytes)
        if size > head_bytes + tail_bytes:
            fh.seek(max(0, size - tail_bytes))
            tail = fh.read(tail_bytes)
        else:
            tail = head if size <= head_bytes else head + fh.read(tail_bytes)
    return head.decode("utf-8", "replace"), tail.decode("utf-8", "replace")


def open_sqlite_ro(path: Path, ctx: Context, tag: str) -> sqlite3.Connection:
    """只读打开 SQLite。被占用、带未合并的 WAL 或无法直接打开时，
    把数据库连同 -wal/-shm 复制到工作目录 tmp 下再只读打开；原文件不会被写入。"""
    uri = f"file:{path.as_posix()}?mode=ro"
    try:
        conn = sqlite3.connect(uri, uri=True)
        conn.execute("SELECT count(*) FROM sqlite_master").fetchone()
        return conn
    except sqlite3.Error:
        pass
    folder = ctx.tmp / tag
    folder.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1(str(path).encode("utf-8", "replace")).hexdigest()[:8]
    for suffix in ("", "-wal", "-shm"):
        src = Path(str(path) + suffix)
        if src.exists():
            shutil.copy2(src, folder / f"{digest}-{path.name}{suffix}")
    copy = folder / f"{digest}-{path.name}"
    conn = sqlite3.connect(f"file:{copy.as_posix()}?mode=ro", uri=True)
    conn.execute("SELECT count(*) FROM sqlite_master").fetchone()
    return conn


# ---------------------------------------------------------------- 写文件

def write_text(path: Path, text: str) -> None:
    """以 UTF-8 写文本，换行固定为 LF（Windows 上避免写成 CRLF）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def write_json(path: Path, data: Any) -> None:
    write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def write_jsonl(path: Path, rows: Iterable[dict[str, Any]]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            n += 1
    return n


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    return list(read_jsonl(path))
