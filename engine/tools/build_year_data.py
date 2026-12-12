"""从采集结果生成正片数据 data/year.json：逐日累计用量、每条主线的活跃度、其余项目的名单。

    python tools/build_year_data.py --work <year-work 目录> --tracks <主线表.json>

主线表由 agent 在和使用者定下主线之后写出，放在 year-work/tracks.json：

    {
      "start": "2026-01-01", "end": "2026-12-31",
      "tracks": { "bot": ["home-ledger", "receipt-ocr"], "report": ["weekly-report"] },
      "domains": { "home": ["home-ledger", "photo-sorter"], "work": ["weekly-report"] },
      "exclude": ["某个不该出现的目录名"]
    }

- tracks：主线的 id（与 script.json 的 tracks 一致）对应哪些项目名。项目名取 days.jsonl 里出现的名字。
- domains：其余项目归到家里还是工作，决定背景小彗星的颜色；没列的算 other。
- exclude：不进入片子的项目名（含尾声滚过的名单）。
只读 days.jsonl，不改采集结果。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="采集结果 → data/year.json")
    ap.add_argument("--work", required=True, help="采集的工作目录（里面有 days.jsonl）")
    ap.add_argument("--tracks", required=True, help="主线表 JSON")
    ap.add_argument("--out", default=str(ROOT / "data" / "year.json"))
    args = ap.parse_args()

    spec = json.loads(Path(args.tracks).read_text(encoding="utf-8"))
    start, end = dt.date.fromisoformat(spec["start"]), dt.date.fromisoformat(spec["end"])
    n = (end - start).days + 1
    exclude = set(spec.get("exclude", []))
    owner = {name: tid for tid, names in spec.get("tracks", {}).items() for name in names}
    domain = {name: dom for dom, names in spec.get("domains", {}).items() for name in names}

    days = [json.loads(line) for line in (Path(args.work) / "days.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    tokens, active = [0.0] * n, [0] * n
    raw = {tid: [0.0] * n for tid in spec.get("tracks", {})}
    first: dict[str, int] = {}
    last_day = 0
    for d in days:
        i = (dt.date.fromisoformat(d["date"]) - start).days
        if i < 0 or i >= n:
            continue
        last_day = max(last_day, i)
        tokens[i] += float(d.get("tokens") or 0)
        active[i] = 1 if (d.get("sessions") or 0) > 0 else 0
        weight = float(d.get("inputs") or d.get("sessions") or 0)  # 活跃度按输入条数算，没有就按会话数
        for p in d.get("projects", []):
            name = p.get("name") or ""
            if not name or name in exclude or name == "未归属":
                continue
            first.setdefault(name, i)
            if name in owner:
                raw[owner[name]][i] += weight * float(p.get("share") or 0)

    # 活跃度：前后各 7 天的三角窗平滑，再按各自的最高值归一
    beams = {}
    for tid, series in raw.items():
        sm = []
        for i in range(n):
            acc = wsum = 0.0
            for k in range(-7, 8):
                if 0 <= i + k < n:
                    w = 8 - abs(k)
                    acc += series[i + k] * w
                    wsum += w
            sm.append(acc / wsum)
        top = max(sm) or 1.0
        beams[tid] = {"inputs": round(sum(series)), "act": [round((v / top) ** 0.6, 3) for v in sm]}

    total = sum(tokens) or 1.0
    acc, energy = 0.0, []
    for v in tokens:
        acc += v
        energy.append(round(acc / total, 4))
    projects = [{"name": name, "first": (start + dt.timedelta(days=i)).isoformat(), "domain": domain.get(name, "other")}
                for name, i in sorted(first.items(), key=lambda kv: kv[1])]

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    data = {"start": spec["start"], "end": spec["end"], "through": (start + dt.timedelta(days=last_day)).isoformat(),
            "energy": energy, "active": active, "tokens_total": round(sum(tokens)), "beams": beams, "projects": projects}
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8", newline="")
    print(f"累计用量 {sum(tokens) / 1e8:.1f} 亿 Token｜有记录的天数 {sum(active)} / {n}｜项目 {len(projects)} 个 → {out}")
    for tid, b in beams.items():
        peak = b["act"].index(max(b["act"]))
        print(f"  {tid}：{b['inputs']} 条输入，最活跃在 {(start + dt.timedelta(days=peak)).isoformat()}")
    missing = [name for name in owner if name not in first]
    if missing:
        print("  主线表里有这些项目名在采集结果里没出现（检查拼写）：", "、".join(missing))
    if sum(tokens) == 0:
        print("  采集结果里没有 Token 记录：左上角的累计用量会一直是 0，可以在 text.json 里把这一行换成别的统计，或在 hud.js 里关掉。")


if __name__ == "__main__":
    main()
