"""正文清洗、压缩与脱敏。

清洗规则：只留用户输入和助手的文字回复。长代码块换成占位符，系统提醒与编辑器注入的标签块删除，
超长粘贴只留首尾。每轮助手回复只留最后一段文字（工具调用之间的过程性旁白不留）。
"""
from __future__ import annotations

import re
from typing import Any, Iterable

import yfcommon as yc

AI_REPLY_LIMIT = 600     # 每轮助手回复保留的字数上限
USER_LONG = 2000         # 超过此字数的用户输入只留首尾
USER_HEAD, USER_TAIL = 800, 300
CODE_BLOCK_LINES = 20    # 超过此行数的代码块换成占位符

_FENCE = re.compile(r"```([\w+.#-]*)[ \t]*\n(.*?)```", re.S)
_TAG_BLOCKS = [re.compile(rf"<{tag}\b[^>]*>.*?</{tag}>", re.S) for tag in (
    "system-reminder", "ide_opened_file", "ide_selection", "ide_diagnostics", "local-command-stdout",
    "local-command-stderr", "user-prompt-submit-hook", "command-stdout", "bash-stdout", "bash-stderr",
    "environment_context", "EnvironmentContext", "user-rule", "steering-reminder", "implicit-rules",
    "current_context", "turn_aborted", "recommended_plugins", "collaboration_mode", "permissions",
    "user_instructions", "codex_internal_context", "in-app-browser-context", "ADDITIONAL_INSTRUCTIONS",
)]
_IMAGE = re.compile(r"\[Image[^\]\n]{0,200}\]")
_LONG_RUN = re.compile(r"\S{240,}")          # base64、压缩后的脚本等无法阅读的长串
_BLANKS = re.compile(r"\n{3,}")


def squeeze(text: str, limit: int | None = None) -> str:
    """压缩一段文字：删标签块、长代码块换占位符、长串略去，可选按字数截断。"""
    text = text or ""
    for pattern in _TAG_BLOCKS:
        text = pattern.sub("", text)
    text = _IMAGE.sub("[图片]", text)

    def fence(m: re.Match) -> str:
        n = m.group(2).count("\n") + 1
        if n > CODE_BLOCK_LINES:
            return f"[代码 {n} 行{(' · ' + m.group(1)) if m.group(1) else ''}]"
        return m.group(0)

    text = _FENCE.sub(fence, text)
    text = _LONG_RUN.sub("[长串略]", text).strip()
    text = _BLANKS.sub("\n\n", text)
    if limit and len(text) > limit:
        text = text[:limit].rstrip() + f"……［后略 {len(text) - limit} 字］"
    return text


def squeeze_user(text: str, long_limit: int = USER_LONG) -> str:
    text = squeeze(text)
    if len(text) > long_limit:
        text = (f"{text[:USER_HEAD].rstrip()}\n［……中间省略 {len(text) - USER_HEAD - USER_TAIL} 字……］\n"
                f"{text[-USER_TAIL:].lstrip()}")
    return text


def fmt_time(value: Any) -> str:
    when = yc.to_local(value)
    return when.strftime("%m-%d %H:%M") if when else ""


class CleanResult:
    def __init__(self) -> None:
        self.text = ""
        self.n_user = 0
        self.user_chars = 0
        self.first_prompt = ""
        self.input_days: dict[str, int] = {}


def format_turns(turns: Iterable[tuple[str, Any, str]], ai_limit: int = AI_REPLY_LIMIT,
                 user_long: int = USER_LONG) -> CleanResult:
    """把轮次清洗成 corpus 正文，同时统计清洗后仍保留的用户输入。"""
    res = CleanResult()
    blocks: list[str] = []
    pending_ai: str | None = None
    last_user = ""
    blocks_since_user = False

    def flush() -> None:
        nonlocal pending_ai, blocks_since_user
        if pending_ai:
            text = squeeze(pending_ai, ai_limit)
            if text:
                blocks.append(f"【AI】\n{text}")
                blocks_since_user = True
        pending_ai = None

    for role, when, text in turns:
        if role == "user":
            flush()
            body = squeeze_user(text or "", user_long)
            if not body:
                continue
            if body == last_user and not blocks_since_user:
                continue            # 连续重复发送的同一条输入只留一条
            last_user, blocks_since_user = body, False
            blocks.append(f"【用户 {fmt_time(when)}】\n{body}".replace("【用户 】", "【用户】"))
            res.n_user += 1
            res.user_chars += len(body)
            if not res.first_prompt:
                res.first_prompt = re.sub(r"\s+", " ", body)[:120]
            moment = yc.to_local(when)
            if moment:
                day = moment.date().isoformat()
                res.input_days[day] = res.input_days.get(day, 0) + 1
        elif role == "ai":
            if text and text.strip():
                pending_ai = text.strip()
        else:  # note：带标题的整块文字（工件、摘要预览等），原样压缩后放入
            flush()
            body = squeeze(text or "", 3000)
            if body:
                blocks.append(body)
                blocks_since_user = True
    flush()
    res.text = "\n\n".join(blocks)
    return res


def shrink(text: str, limit: int) -> str:
    """把过长的清洗正文压到 limit 字以内：先压缩每轮，仍超长则均匀抽取各轮，保留首尾。"""
    if len(text) <= limit:
        return text
    parts = text.split("\n\n【")
    turns = [parts[0]] + ["【" + p for p in parts[1:]]
    for user_cap, ai_cap in ((600, 200), (300, 120), (160, 60)):
        squeezed = [squeeze(t, user_cap if t.startswith("【用户") else ai_cap) for t in turns]
        if sum(len(t) for t in squeezed) + 2 * len(squeezed) <= limit:
            return "\n\n".join(squeezed)
        turns = squeezed
    budget = limit - 80
    keep_first, keep_last = max(1, len(turns) // 10), max(1, len(turns) // 10)
    middle = turns[keep_first:len(turns) - keep_last]
    head, tail = turns[:keep_first], turns[len(turns) - keep_last:]
    used = sum(len(t) + 2 for t in head + tail)
    avg = max(1, sum(len(t) + 2 for t in middle) // max(1, len(middle)))
    can = max(0, (budget - used) // avg)
    if can >= len(middle):
        picked = middle
    elif can == 0:
        picked = []
    else:
        idx = sorted({round(i * (len(middle) - 1) / max(1, can - 1)) for i in range(can)})
        picked = [middle[i] for i in idx]
    omitted = len(middle) - len(picked)
    body = "\n\n".join(head + picked + tail)
    return body[:limit] + (f"\n\n［已均匀抽样，略去 {omitted} 轮］" if omitted else "")


# ---------------------------------------------------------------- 脱敏

_SECRET_RULES: list[tuple[str, re.Pattern, str]] = [
    ("私钥块", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\Z)", re.S), "[已脱敏:私钥]"),
    ("sk-密钥", re.compile(r"\bsk-[A-Za-z0-9][A-Za-z0-9_\-]{14,}"), "[已脱敏:sk-密钥]"),
    ("GitHub令牌", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})"), "[已脱敏:GitHub令牌]"),
    ("AWS密钥", re.compile(r"\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b"), "[已脱敏:AWS密钥]"),
    ("Google密钥", re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}"), "[已脱敏:Google密钥]"),
    ("Slack令牌", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"), "[已脱敏:Slack令牌]"),
    ("Bearer", re.compile(r"\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=\-]{16,}", re.I), r"\1 [已脱敏]"),
    ("JWT", re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{6,}"), "[已脱敏:JWT]"),
    ("URL口令", re.compile(r"(://[^/\s:@]{1,64}):(?!\[已脱敏)([^/\s@]{3,})@"), r"\1:[已脱敏]@"),
    ("赋值口令", re.compile(
        r"(?i)\b((?:[a-z0-9_.-]*?)(?:api[_-]?key|apikey|secret|token|passwd|password|pwd|access[_-]?key|private[_-]?key)"
        r"[a-z0-9_.-]*)(\s*[:=]\s*[\"']?)([^\s\"',;&<>]{8,})"), r"\1\2[已脱敏]"),
    ("中文口令", re.compile(r"(密码|口令|密钥|令牌)(\s*[:：=是为]?\s*)([!-~]{6,})"), r"\1\2[已脱敏]"),
]


def redact(text: str) -> tuple[str, dict[str, int]]:
    """发送前对密钥样式的字符串脱敏，返回 (新文本, 各类命中次数)。"""
    hits: dict[str, int] = {}
    for name, pattern, repl in _SECRET_RULES:
        text, n = pattern.subn(repl, text)
        if n:
            hits[name] = hits.get(name, 0) + n
    return text, hits
