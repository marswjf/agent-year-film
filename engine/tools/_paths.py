"""工程的几处位置，与 tools/paths.mjs 同一套规则：film.config.json 的 build 优先，其次环境变量 BUILD_ROOT，默认工程下的 .build。"""
from __future__ import annotations

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_cfg_file = ROOT / "film.config.json"
CONFIG = json.loads(_cfg_file.read_text(encoding="utf-8")) if _cfg_file.exists() else {}


def _expand(p: str) -> Path:
    return Path.home() / p[1:].lstrip("\\/") if p.startswith("~") else Path(p)


if CONFIG.get("build"):
    BUILD = (ROOT / _expand(CONFIG["build"])).resolve()
elif os.environ.get("BUILD_ROOT"):
    BUILD = Path(os.environ["BUILD_ROOT"]) / ROOT.name
else:
    BUILD = ROOT / ".build"
