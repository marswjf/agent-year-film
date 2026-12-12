#!/usr/bin/env python3
"""摘要：为每个会话生成「在做什么」的结构化摘要，写 digests.jsonl。

输入是 extract.py 产出的 index.jsonl 和 corpus/。有两种做法：

  1. 调 OpenAI 兼容接口（推荐）。接口参数从环境变量读取，或用 --env 指定一个 KEY=VALUE 文件：
         YEAR_FILM_BASE_URL   例如 https://api.example.com/v1
         YEAR_FILM_API_KEY
         YEAR_FILM_MODEL
     发送前会对密钥样式的字符串脱敏（sk-…、ghp_…、AKIA…、Bearer …、私钥块、password=… 等）。
     对话正文会发给该接口，必须先征得使用者同意；确认后加 --yes 才会发送。

  2. 交给使用者自己的 agent 派子代理处理：--emit-tasks <目录> 把待摘要会话按批写成任务书，
     子代理按任务书写回结果文件，再用 --collect-tasks <目录> 并入 digests.jsonl。
     注意：子代理方式消耗订阅额度很多，不推荐；有外部接口时优先用方式 1。

常用顺序：
    python digest.py --plan                    # 不发请求，只估算请求次数与输入字数
    python digest.py --pilot 20 --yes          # 分层抽 20 个会话先试，核对摘要质量
    python digest.py --yes                     # 全量；已摘要的会话自动跳过，中断后重跑即续跑
    python digest.py --emit-tasks ./tasks      # 方式 2：生成任务书
    python digest.py --collect-tasks ./tasks   # 方式 2：收回结果

断点续跑：digests.jsonl 里已有同一版提示词的会话直接跳过；请求结果另按「提示词+模型+输入」哈希缓存在
<work>/cache/digest/。修改 prompts/ 下的提示词后版本号变化，会话会重新摘要。--redo 强制全部重做。
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import os
import random
import re
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import yfcommon as yc  # noqa: E402
import textutil  # noqa: E402

PROMPT_DIR = Path(__file__).resolve().parent / "prompts"
FIELDS = ("doing", "project", "domain", "result", "breakthrough", "quote")
DOMAINS = ("生活", "工作", "学习", "其它")
RESULTS = ("完成", "部分完成", "放弃", "不明")


# ---------------------------------------------------------------- 提示词

def render(template: str, **values: str) -> str:
    for key, value in values.items():
        template = template.replace("{{" + key + "}}", value)
    return template


class Prompts:
    def __init__(self, lang: str) -> None:
        def read(name: str) -> str:
            return (PROMPT_DIR / name).read_text(encoding="utf-8")

        texts = {n: read(n) for n in ("system.txt", "fields.txt", "batch.txt", "chunk.txt", "merge.txt", "task.md")}
        self.system = render(texts["system.txt"], lang=lang).strip()
        self.fields = texts["fields.txt"].strip()
        self.batch = texts["batch.txt"]
        self.chunk = texts["chunk.txt"]
        self.merge = texts["merge.txt"].strip()
        self.task = texts["task.md"]
        digest = hashlib.sha1((lang + "".join(texts[k] for k in sorted(texts))).encode("utf-8")).hexdigest()
        self.version = digest[:8]


def meta_block(u: dict[str, Any]) -> str:
    def when(v: str | None) -> str:
        return (v or "")[:16].replace("T", " ")

    return (f"工具：{yc.LABELS.get(u['tool'], u['tool'])}；时间：{when(u.get('start'))} 至 {when(u.get('end'))}；"
            f"正文等级：{yc.LEVEL_TEXT.get(u.get('content'), '')}\n"
            f"工作目录末级：{u.get('project') or '（目录没有项目含义或未知）'}\n"
            f"客户端标题：{u.get('title') or '无'}\n"
            f"使用者输入条数：{u.get('n_user')}")


def unit_block(label: str, u: dict[str, Any], text: str) -> str:
    return f"===== 会话 {label} =====\n【会话元数据】\n{meta_block(u)}\n\n【对话记录】\n{text}"


# ---------------------------------------------------------------- 会话清单

def load_units(work: Path, tools: list[str], since: str | None, until: str | None,
               min_chars: int) -> tuple[list[dict[str, Any]], dict[str, int]]:
    rows = yc.load_jsonl(work / "index.jsonl")
    if not rows:
        raise SystemExit(f"{work / 'index.jsonl'} 不存在或为空，请先运行 extract.py")
    counts = collections.Counter()
    units = []
    for r in rows:
        if r.get("tool") not in tools:
            continue
        day = (r.get("start") or "")[:10]
        if (since and day < since) or (until and day > until):
            continue
        counts["in_scope"] += 1
        if not r.get("corpus") or not (work / r["corpus"]).is_file():
            counts["no_text"] += 1
            continue
        if r.get("clean_chars", 0) < min_chars:
            counts["too_short"] += 1
            continue
        r = dict(r)
        r["size"] = r["clean_chars"]
        units.append(r)
    units.sort(key=lambda u: (u.get("start") or "", u["key"]))
    return units, dict(counts)


def unit_text(work: Path, u: dict[str, Any], hits: collections.Counter | None = None) -> str:
    text = (work / u["corpus"]).read_text(encoding="utf-8")
    text, found = textutil.redact(text)
    if hits is not None:
        hits.update(found)
    return text


def load_done(path: Path, version: str) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """返回 (全部记录, 其中提示词版本相同的记录)。"""
    allrec: dict[str, dict[str, Any]] = {}
    for rec in yc.load_jsonl(path):
        if rec.get("key"):
            allrec[rec["key"]] = rec
    return allrec, {k: r for k, r in allrec.items() if r.get("prompt_version") == version}


# ---------------------------------------------------------------- 打包与分块

def plan_batches(units: list[dict[str, Any]], batch_chars: int, batch_max: int
                 ) -> tuple[list[list[dict[str, Any]]], list[dict[str, Any]]]:
    """同一项目、时间相邻的短会话装进同一个请求；超过 batch_chars 的单独处理。"""
    groups: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    longs: list[dict[str, Any]] = []
    for u in units:
        if u["size"] > batch_chars:
            longs.append(u)
        else:
            groups[u.get("project") or f"无项目|{u['tool']}"].append(u)
    batches: list[list[dict[str, Any]]] = []
    for _, members in sorted(groups.items(), key=lambda kv: min(u.get("start") or "" for u in kv[1])):
        cur: list[dict[str, Any]] = []
        size = 0
        for u in sorted(members, key=lambda u: u.get("start") or ""):
            if cur and (size + u["size"] > batch_chars or len(cur) >= batch_max):
                batches.append(cur)
                cur, size = [], 0
            cur.append(u)
            size += u["size"]
        if cur:
            batches.append(cur)
    batches.sort(key=lambda b: b[0].get("start") or "")
    return batches, longs


def split_chunks(text: str, chunk_chars: int, max_chunks: int) -> list[str]:
    if len(text) <= chunk_chars:
        return [text]
    parts = text.split("\n\n【")
    turns = [parts[0]] + ["【" + p for p in parts[1:]]
    if len(text) > chunk_chars * max_chunks:      # 超长会话：先压缩每一轮
        turns = [textutil.squeeze(t, 600 if t.startswith("【用户") else 200) for t in turns]
    chunks, cur = [], ""
    for t in turns:
        if cur and len(cur) + len(t) > chunk_chars:
            chunks.append(cur)
            cur = ""
        cur += ("\n\n" if cur else "") + t[:chunk_chars]
    if cur:
        chunks.append(cur)
    if len(chunks) > max_chunks:                  # 仍然过长：均匀抽取
        idx = sorted({round(i * (len(chunks) - 1) / (max_chunks - 1)) for i in range(max_chunks)})
        chunks = [chunks[i] for i in idx]
    return chunks


def estimate_requests(batches: list[list[dict[str, Any]]], longs: list[dict[str, Any]], chunk_chars: int,
                      max_chunks: int) -> tuple[int, int]:
    n_long = 0
    for u in longs:
        k = min(max_chunks, -(-u["size"] // chunk_chars))
        n_long += k + (1 if k > 1 else 0)
    return len(batches) + n_long, n_long


# ---------------------------------------------------------------- 脱敏之外的解析

def parse_json(text: str) -> dict[str, Any] | None:
    text = re.sub(r"^```(?:json)?|```$", "", (text or "").strip(), flags=re.M).strip()
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b <= a:
        return None
    try:
        obj = json.loads(text[a:b + 1])
    except ValueError:
        return None
    return obj if isinstance(obj, dict) else None


def normalize(obj: dict[str, Any]) -> dict[str, str]:
    out = {k: str(obj.get(k) or "").strip() for k in FIELDS}
    domain = out["domain"]
    out["domain"] = next((d for d in DOMAINS if d in domain), "其它" if domain or out["doing"] else "")
    result = out["result"]
    out["result"] = next((r for r in ("部分完成", "完成", "放弃", "不明") if r in result), "不明" if out["doing"] else "")
    out["quote"] = out["quote"][:120]
    return out


def make_record(u: dict[str, Any], obj: dict[str, Any], mode: str, model: str, version: str) -> dict[str, Any]:
    fields = normalize(obj)
    return {
        "key": u["key"], "tool": u["tool"], "id": u["id"], "date": (u.get("start") or "")[:10],
        "start": u.get("start"), "end": u.get("end"), "project_dir": u.get("project"),
        "n_user": u.get("n_user"), "clean_chars": u.get("clean_chars"),
        **fields, "mode": mode, "model": model, "prompt_version": version,
    }


# ---------------------------------------------------------------- 接口

class ApiFatal(RuntimeError):
    """鉴权失败、接口不存在等重试也不会好的错误：整个运行立即中止。"""


class Limiter:
    def __init__(self, per_hour: int) -> None:
        self.interval = 3600 / max(1, per_hour)
        self.lock = threading.Lock()
        self.next_at = 0.0

    def wait(self) -> None:
        with self.lock:
            now = time.monotonic()
            start = max(now, self.next_at)
            self.next_at = start + self.interval
        if start > now:
            time.sleep(start - now)


class Api:
    def __init__(self, base_url: str, key: str, model: str, cache_dir: Path, per_hour: int, timeout: int,
                 max_tokens_cap: int) -> None:
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.key, self.model, self.timeout = key, model, timeout
        self.cache = cache_dir / re.sub(r"[^A-Za-z0-9._-]", "_", model)
        self.limiter = Limiter(per_hour)
        self.cap = max_tokens_cap
        self.stats: collections.Counter = collections.Counter()
        self.lock = threading.Lock()
        self.abort = threading.Event()
        self.token_param = "max_tokens"
        self.use_temperature = True
        self.ctx = ssl.create_default_context()

    def bump(self, key: str, n: int = 1) -> None:
        with self.lock:
            self.stats[key] += n

    def chat(self, system: str, user: str, version: str, max_tokens: int) -> dict[str, Any]:
        """一次请求（带缓存与重试）。返回 {"json", "usage", "cached"}。"""
        max_tokens = min(max_tokens, self.cap)
        key = hashlib.sha256(f"{version}|{self.model}|{system}|{user}".encode("utf-8")).hexdigest()
        cache = self.cache / f"{key}.json"
        if cache.exists():
            try:
                hit = json.loads(cache.read_text(encoding="utf-8"))
                if hit.get("json") is not None:
                    self.bump("cached")
                    return {**hit, "cached": True}
            except ValueError:
                pass
        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        last_err = ""
        for attempt in range(5):
            if self.abort.is_set():
                raise ApiFatal("已中止")
            self.limiter.wait()
            payload: dict[str, Any] = {"model": self.model, "messages": messages, self.token_param: max_tokens}
            if self.use_temperature:
                payload["temperature"] = 0.3
            req = urllib.request.Request(
                self.url, data=json.dumps(payload).encode("utf-8"),
                headers={"Authorization": f"Bearer {self.key}", "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=self.timeout, context=self.ctx) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                body = exc.read()[:400].decode("utf-8", "replace")
                last_err = f"HTTP {exc.code}: {body[:200]}"
                self.bump(f"http_{exc.code}")
                if exc.code in (401, 403, 404):
                    self.abort.set()
                    raise ApiFatal(f"接口拒绝请求（{last_err}）。请检查 YEAR_FILM_BASE_URL、YEAR_FILM_API_KEY、YEAR_FILM_MODEL")
                if exc.code == 400:
                    if "max_completion_tokens" in body and self.token_param == "max_tokens":
                        self.token_param = "max_completion_tokens"
                        continue
                    if "temperature" in body and self.use_temperature:
                        self.use_temperature = False
                        continue
                    time.sleep(2)
                    continue
                wait = exc.headers.get("Retry-After") if exc.headers else None
                delay = float(wait) if wait and wait.replace(".", "", 1).isdigit() else min(120, 10 * 2 ** attempt)
                time.sleep(delay)
                continue
            except Exception as exc:        # 超时、连接中断
                last_err = repr(exc)
                self.bump("net_error")
                time.sleep(min(120, 5 * 2 ** attempt))
                continue
            msg = ((data.get("choices") or [{}])[0].get("message") or {})
            content = msg.get("content") or ""
            if isinstance(content, list):
                content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
            obj = parse_json(content)
            self.bump("requests")
            if obj is None:
                self.bump("bad_json")
                last_err = "返回内容不是合法 JSON：" + content[:120]
                messages = [*messages[:2], {"role": "assistant", "content": content},
                            {"role": "user", "content": "上面的输出不是合法 JSON。请只输出一个 JSON 对象。"}]
                continue
            out = {"json": obj, "usage": data.get("usage")}
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
            return {**out, "cached": False}
        raise RuntimeError(last_err or "请求失败")


# ---------------------------------------------------------------- 执行

class Sink:
    """追加写 digests.jsonl，崩溃或中断后已完成的会话不丢。"""

    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.fh = open(path, "a", encoding="utf-8", newline="\n")
        self.lock = threading.Lock()
        self.records: dict[str, dict[str, Any]] = {}
        self.errors: list[dict[str, str]] = []

    def add(self, rec: dict[str, Any]) -> None:
        with self.lock:
            self.fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            self.fh.flush()
            self.records[rec["key"]] = rec

    def fail(self, u: dict[str, Any], error: str) -> None:
        with self.lock:
            self.errors.append({"key": u["key"], "error": error[:300]})

    def close(self) -> None:
        self.fh.close()


class Runner:
    def __init__(self, api: Api, prompts: Prompts, work: Path, sink: Sink, args: argparse.Namespace) -> None:
        self.api, self.p, self.work, self.sink, self.args = api, prompts, work, sink, args

    def single(self, u: dict[str, Any]) -> None:
        try:
            text = unit_text(self.work, u)
            chunks = split_chunks(text, self.args.chunk_chars, self.args.max_chunks)
            mt = 4000
            if len(chunks) == 1:
                user = render(self.p.chunk, fields=self.p.fields, part="全文") + \
                    f"\n\n【会话元数据】\n{meta_block(u)}\n\n【对话记录】\n{chunks[0]}"
                r = self.api.chat(self.p.system, user, self.p.version, mt)
                self.sink.add(make_record(u, r["json"], "single", self.api.model, self.p.version))
                return
            parts = []
            for i, c in enumerate(chunks):
                user = render(self.p.chunk, fields=self.p.fields, part=f"第 {i + 1}/{len(chunks)} 段") + \
                    f"\n\n【会话元数据】\n{meta_block(u)}\n\n【对话记录】\n{c}"
                parts.append(self.api.chat(self.p.system, user, self.p.version, mt)["json"])
            merge = self.p.merge + "\n\n【会话元数据】\n" + meta_block(u) + "\n\n" + "\n\n".join(
                f"【第 {i + 1} 段】\n" + json.dumps(p, ensure_ascii=False) for i, p in enumerate(parts))
            r = self.api.chat(self.p.system, self.p.fields + "\n\n" + merge, self.p.version, mt)
            self.sink.add(make_record(u, r["json"], f"chunked×{len(chunks)}", self.api.model, self.p.version))
        except ApiFatal:
            raise
        except Exception as exc:
            self.sink.fail(u, str(exc))

    def batch(self, batch: list[dict[str, Any]]) -> None:
        if len(batch) == 1:
            return self.single(batch[0])
        try:
            blocks = [unit_block(str(i + 1), u, unit_text(self.work, u)) for i, u in enumerate(batch)]
            user = render(self.p.batch, fields=self.p.fields, n=str(len(batch))) + "\n\n" + "\n\n".join(blocks)
            r = self.api.chat(self.p.system, user, self.p.version, min(32000, 1500 + 700 * len(batch)))
        except ApiFatal:
            raise
        except Exception:
            self.api.bump("batch_failed")
            for u in batch:
                self.single(u)
            return
        got: dict[str, dict[str, Any]] = {}
        results = r["json"].get("results")
        for item in results if isinstance(results, list) else []:
            if isinstance(item, dict):
                got[re.sub(r"\D", "", str(item.get("unit", "")))] = item
        missing = []
        for i, u in enumerate(batch):
            item = got.get(str(i + 1))
            if item and str(item.get("doing") or "").strip():
                self.sink.add(make_record(u, item, f"batch×{len(batch)}", self.api.model, self.p.version))
            else:
                missing.append(u)
        if missing:
            self.api.bump("batch_missing", len(missing))
            for u in missing:
                self.single(u)


# ---------------------------------------------------------------- 抽样

def pick_pilot(units: list[dict[str, Any]], n: int, seed: int) -> list[dict[str, Any]]:
    """分层抽样：按（月份, 工具）分层，各层轮流各取一个，优先有 2 条以上用户输入的会话。"""
    rng = random.Random(seed)
    pool = [u for u in units if (u.get("n_user") or 0) >= 2 and u["size"] >= 300] or units
    strata: dict[tuple[str, str], list[dict[str, Any]]] = collections.defaultdict(list)
    for u in pool:
        strata[((u.get("start") or "")[:7], u["tool"])].append(u)
    layers = list(strata.values())
    for layer in layers:
        rng.shuffle(layer)
    rng.shuffle(layers)
    chosen: list[dict[str, Any]] = []
    while len(chosen) < n and any(layers):
        for layer in layers:
            if layer and len(chosen) < n:
                chosen.append(layer.pop())
    return sorted(chosen, key=lambda u: u.get("start") or "")


# ---------------------------------------------------------------- 环境

def load_env_file(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:]
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
            v = v[1:-1]
        if k.startswith("YEAR_FILM_"):
            env[k] = v
    return env


def get_config(args: argparse.Namespace, need_key: bool) -> dict[str, str]:
    cfg: dict[str, str] = {}
    if args.env:
        cfg.update(load_env_file(Path(args.env).expanduser()))
    for k in ("YEAR_FILM_BASE_URL", "YEAR_FILM_API_KEY", "YEAR_FILM_MODEL"):
        if os.environ.get(k):
            cfg[k] = os.environ[k]        # 环境变量优先于文件
    if args.base_url:
        cfg["YEAR_FILM_BASE_URL"] = args.base_url
    if args.model:
        cfg["YEAR_FILM_MODEL"] = args.model
    if need_key:
        missing = [k for k in ("YEAR_FILM_BASE_URL", "YEAR_FILM_API_KEY", "YEAR_FILM_MODEL") if not cfg.get(k)]
        if missing:
            raise SystemExit("缺少接口参数：" + "、".join(missing) +
                             "。请设置环境变量，或用 --env <文件> 提供（文件里写 KEY=VALUE，每行一个）。")
    return cfg


# ---------------------------------------------------------------- 主流程

def write_final(path: Path, records: dict[str, dict[str, Any]]) -> None:
    yc.write_jsonl(path, sorted(records.values(), key=lambda r: (r.get("start") or "", r["key"])))


def select_todo(args: argparse.Namespace, work: Path, prompts: Prompts, tools: list[str]
                ) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, dict[str, Any]]]:
    units, counts = load_units(work, tools, yc.parse_day(args.since), yc.parse_day(args.until), args.min_chars)
    allrec, same = load_done(work / "digests.jsonl", prompts.version)
    if args.redo:
        same = {}
    counts["units"] = len(units)
    if args.pilot:      # 先按固定种子抽样，再扣掉已完成的：重复运行同一条命令就是续跑
        units = pick_pilot(units, args.pilot, args.seed)
        counts["pilot"] = len(units)
    todo = [u for u in units if u["key"] not in same]
    counts["done"] = len(units) - len(todo)
    return todo, counts, allrec


def cmd_plan(args: argparse.Namespace, work: Path, prompts: Prompts, tools: list[str]) -> int:
    todo, counts, _ = select_todo(args, work, prompts, tools)
    cfg = get_config(args, need_key=False)
    hits: collections.Counter = collections.Counter()
    for u in todo:
        unit_text(work, u, hits)
    batches, longs = plan_batches(todo, args.batch_chars, args.batch_max)
    n_req, n_long_req = estimate_requests(batches, longs, args.chunk_chars, args.max_chunks)
    chars = sum(u["size"] for u in todo)
    print(f"范围内会话 {counts.get('in_scope', 0)} 个：无正文 {counts.get('no_text', 0)}（只有时间骨架，不摘要）、"
          f"正文少于 {args.min_chars} 字 {counts.get('too_short', 0)}（不摘要）、可摘要 {counts.get('units', 0)}")
    scope = f"--pilot {args.pilot} 分层抽出 {counts['pilot']} 个，其中" if args.pilot else "其中"
    print(f"{scope}已有同版本摘要 {counts.get('done', 0)} 个（跳过）；本次待摘要 {len(todo)} 个")
    if todo:
        sizes = sorted(u["size"] for u in todo)
        print(f"待摘要正文：共 {chars:,} 字；单个会话中位 {sizes[len(sizes) // 2]:,} 字，最大 {sizes[-1]:,} 字")
        print(f"请求打包：合并请求 {len(batches)} 个（每个最多 {args.batch_max} 个会话、约 {args.batch_chars:,} 字）；"
              f"超长会话 {len(longs)} 个（分块，共约 {n_long_req} 次请求）")
        est_tokens = int((chars + 900 * n_req) * 0.7)
        hours = max(n_req / args.rate_per_hour, n_req * 45 / 3600 / max(1, args.concurrency))
        print(f"预计请求约 {n_req} 次；输入约 {chars + 900 * n_req:,} 字（约 {est_tokens:,} token，按中文粗估）；"
              f"在并发 {args.concurrency}、每小时 {args.rate_per_hour} 次的限制下约 {hours:.1f} 小时")
        if hits:
            print("发送前将脱敏：" + "、".join(f"{k} {v} 处" for k, v in hits.most_common()))
        else:
            print("发送前脱敏：未发现密钥样式的字符串")
    model = cfg.get("YEAR_FILM_MODEL") or "（未设置 YEAR_FILM_MODEL）"
    host = urllib.parse.urlparse(cfg.get("YEAR_FILM_BASE_URL", "")).netloc or "（未设置 YEAR_FILM_BASE_URL）"
    print(f"接口：{host}；模型：{model}；密钥：{'已设置' if cfg.get('YEAR_FILM_API_KEY') else '未设置'}；"
          f"提示词版本：{prompts.version}")
    print("本命令没有发送任何请求。")
    return 0


def cmd_run(args: argparse.Namespace, work: Path, prompts: Prompts, tools: list[str]) -> int:
    todo, counts, allrec = select_todo(args, work, prompts, tools)
    cfg = get_config(args, need_key=True)
    host = urllib.parse.urlparse(cfg["YEAR_FILM_BASE_URL"]).netloc
    if not todo:
        print("没有待摘要的会话（已有同版本摘要的会话会跳过；要重做请加 --redo）。")
        return 0
    batches, longs = plan_batches(todo, args.batch_chars, args.batch_max)
    n_req, _ = estimate_requests(batches, longs, args.chunk_chars, args.max_chunks)
    if not args.yes:
        print(f"将向 {host} 发送 {len(todo)} 个会话的清洗后对话正文（共约 {sum(u['size'] for u in todo):,} 字，"
              f"约 {n_req} 次请求；密钥样式的字符串会先脱敏）。")
        print("这些内容包含使用者与 AI 的对话，必须先征得使用者同意。确认后加 --yes 重新运行。")
        return 2
    api = Api(cfg["YEAR_FILM_BASE_URL"], cfg["YEAR_FILM_API_KEY"], cfg["YEAR_FILM_MODEL"],
              work / "cache" / "digest", args.rate_per_hour, args.timeout, args.max_output_tokens)
    sink = Sink(work / "digests.jsonl")
    runner = Runner(api, prompts, work, sink, args)
    print(f"开始：{len(todo)} 个会话，约 {n_req} 次请求；接口 {host}；模型 {api.model}；提示词 {prompts.version}", flush=True)
    jobs = [(runner.batch, b) for b in batches] + [(runner.single, u) for u in longs]
    t0 = time.time()
    done = 0
    fatal: str | None = None
    try:
        with ThreadPoolExecutor(max(1, args.concurrency)) as pool:
            futures = {pool.submit(fn, arg): arg for fn, arg in jobs}
            for fut in as_completed(futures):
                arg = futures[fut]
                size = len(arg) if isinstance(arg, list) else 1
                try:
                    fut.result()
                except ApiFatal as exc:
                    fatal = str(exc)
                    for f in futures:
                        f.cancel()
                    break
                done += size
                print(f"[{done}/{len(todo)}] 已完成，成功 {len(sink.records)}，失败 {len(sink.errors)}", flush=True)
    finally:
        sink.close()
    merged = {**allrec, **sink.records}
    write_final(work / "digests.jsonl", merged)
    if sink.errors:
        yc.write_json(work / "digest-errors.json", sink.errors)
    print(f"结束：用时 {(time.time() - t0) / 60:.1f} 分钟；成功 {len(sink.records)}、失败 {len(sink.errors)}；"
          f"请求统计 {dict(api.stats)}")
    print(f"digests.jsonl 现有 {len(merged)} 条" + (f"；失败明细见 {work / 'digest-errors.json'}，重跑即可补做" if sink.errors else ""))
    if fatal:
        print("已中止：" + fatal)
        return 1
    return 0 if not sink.errors else 3


def cmd_emit(args: argparse.Namespace, work: Path, prompts: Prompts, tools: list[str]) -> int:
    out = Path(args.emit_tasks).expanduser().resolve()
    todo, counts, _ = select_todo(args, work, prompts, tools)
    if not todo:
        print("没有待摘要的会话。")
        return 0
    out.mkdir(parents=True, exist_ok=True)
    batches, longs = plan_batches(todo, args.task_chars, args.task_max)
    units_all = batches + [[u] for u in longs]
    units_all.sort(key=lambda b: b[0].get("start") or "")
    hits: collections.Counter = collections.Counter()
    for n, batch in enumerate(units_all, 1):
        bid = f"{n:03d}"
        result_path = out / f"result-{bid}.json"
        blocks = []
        for u in batch:
            text = textutil.shrink(unit_text(work, u, hits), args.task_chars)
            blocks.append(unit_block(u["key"], u, text))
        body = render(prompts.task, batch_id=bid, n=str(len(batch)), result_path=str(result_path),
                      system=prompts.system, fields=prompts.fields, units="\n\n".join(blocks))
        yc.write_text(out / f"task-{bid}.md", body)
        yc.write_json(out / f"task-{bid}.manifest.json", {
            "batch_id": bid, "result": result_path.name, "prompt_version": prompts.version,
            "units": [u["key"] for u in batch]})
    print(f"已写入 {len(units_all)} 份任务书到 {out}（共 {len(todo)} 个会话；每份对应一个 result-NNN.json）。")
    if hits:
        print("任务书里已脱敏：" + "、".join(f"{k} {v} 处" for k, v in hits.most_common()))
    print("下一步：让使用者的 agent 为每份 task-NNN.md 派一个子代理，要求它读任务书并把结果写到任务书指定的文件；"
          "全部完成后运行 digest.py --collect-tasks " + str(out))
    print("提醒：子代理方式消耗订阅额度很多，不推荐；有外部接口时优先用接口。派发前须征得使用者同意。")
    return 0


def cmd_collect(args: argparse.Namespace, work: Path, prompts: Prompts, tools: list[str]) -> int:
    folder = Path(args.collect_tasks).expanduser().resolve()
    manifests = sorted(folder.glob("task-*.manifest.json"))
    if not manifests:
        raise SystemExit(f"{folder} 里没有 task-*.manifest.json，请先运行 --emit-tasks")
    index = {r["key"]: r for r in yc.load_jsonl(work / "index.jsonl")}
    allrec, _ = load_done(work / "digests.jsonl", prompts.version)
    new, missing_files, bad = {}, [], []
    for mf in manifests:
        meta = json.loads(mf.read_text(encoding="utf-8"))
        res_path = folder / meta["result"]
        if not res_path.is_file():
            missing_files.append(meta["result"])
            continue
        obj = parse_json(res_path.read_text(encoding="utf-8-sig"))
        results = obj.get("results") if obj else None
        if not isinstance(results, list):
            bad.append((meta["result"], "不是 {\"results\": [...]} 格式"))
            continue
        got = {str(i.get("unit", "")).strip(): i for i in results if isinstance(i, dict)}
        for key in meta["units"]:
            item = got.get(key)
            if not item or not str(item.get("doing") or "").strip():
                bad.append((key, "结果里缺这个会话或 doing 为空"))
                continue
            u = index.get(key)
            if not u:
                bad.append((key, "索引里没有这个会话"))
                continue
            new[key] = make_record(u, item, "agent-task", "subagent", meta.get("prompt_version") or prompts.version)
    merged = {**allrec, **new}
    write_final(work / "digests.jsonl", merged)
    print(f"收回 {len(new)} 条；digests.jsonl 现有 {len(merged)} 条")
    if missing_files:
        print(f"还没有结果文件的任务 {len(missing_files)} 个：" + "、".join(missing_files[:10]) + (" …" if len(missing_files) > 10 else ""))
    for what, why in bad[:15]:
        print(f"  无效：{what}（{why}）")
    if len(bad) > 15:
        print(f"  …另有 {len(bad) - 15} 条无效")
    return 0 if not (missing_files or bad) else 3


def main() -> int:
    yc.setup_console()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    yc.add_common_args(ap)
    ap.add_argument("--tools", default="all", help="只处理这些来源，逗号分隔；默认全部")
    ap.add_argument("--since", default=None, help="起始日期 YYYY-MM-DD（含）")
    ap.add_argument("--until", default=None, help="截止日期 YYYY-MM-DD（含）")
    mode = ap.add_argument_group("运行方式（互斥；都不选则调用接口）")
    mode.add_argument("--plan", action="store_true", help="不发请求，只估算请求次数、输入字数与脱敏命中")
    mode.add_argument("--pilot", type=int, default=0, metavar="N", help="分层抽 N 个会话先试（按月份×工具分层）")
    mode.add_argument("--emit-tasks", metavar="目录", help="不调接口，把待摘要会话按批写成任务书，供 agent 派子代理处理（消耗订阅额度多，不推荐）")
    mode.add_argument("--collect-tasks", metavar="目录", help="把子代理写回的结果并入 digests.jsonl")
    api = ap.add_argument_group("接口")
    api.add_argument("--yes", action="store_true", help="确认已征得使用者同意，允许把清洗后的正文发送到接口")
    api.add_argument("--env", metavar="文件", help="KEY=VALUE 文件，读取 YEAR_FILM_BASE_URL / API_KEY / MODEL；环境变量优先")
    api.add_argument("--base-url", help="覆盖 YEAR_FILM_BASE_URL")
    api.add_argument("--model", help="覆盖 YEAR_FILM_MODEL")
    api.add_argument("--concurrency", type=int, default=4, help="并发请求数（默认 4）")
    api.add_argument("--rate-per-hour", type=int, default=600, help="每小时请求上限（默认 600）")
    api.add_argument("--timeout", type=int, default=600, help="单次请求超时秒数（默认 600）")
    api.add_argument("--max-output-tokens", type=int, default=32000, help="单次输出 token 上限的封顶值（默认 32000）")
    tune = ap.add_argument_group("打包")
    tune.add_argument("--min-chars", type=int, default=60, help="清洗后正文少于此字数的会话不摘要（默认 60）")
    tune.add_argument("--batch-chars", type=int, default=36000, help="一个合并请求装入的正文字数上限（默认 36000）")
    tune.add_argument("--batch-max", type=int, default=12, help="一个合并请求最多装几个会话（默认 12）")
    tune.add_argument("--chunk-chars", type=int, default=36000, help="超长会话的分块大小（默认 36000）")
    tune.add_argument("--max-chunks", type=int, default=8, help="超长会话最多分几块，超出则均匀抽样（默认 8）")
    tune.add_argument("--task-chars", type=int, default=60000, help="任务书：每份的正文字数上限，单个会话超出则抽样压缩（默认 60000）")
    tune.add_argument("--task-max", type=int, default=15, help="任务书：每份最多几个会话（默认 15）")
    tune.add_argument("--lang", default="中文", help="摘要使用的语言（默认 中文）")
    tune.add_argument("--redo", action="store_true", help="忽略已有摘要，全部重做")
    tune.add_argument("--seed", type=int, default=20260101, help="--pilot 的随机种子")
    args = ap.parse_args()

    yc.set_tz(args.tz)
    work = Path(args.work).expanduser().resolve()
    tools = yc.parse_tools(args.tools)
    prompts = Prompts(args.lang)
    if args.collect_tasks:
        return cmd_collect(args, work, prompts, tools)
    if args.emit_tasks:
        return cmd_emit(args, work, prompts, tools)
    if args.plan:
        return cmd_plan(args, work, prompts, tools)
    return cmd_run(args, work, prompts, tools)


if __name__ == "__main__":
    sys.exit(main())
