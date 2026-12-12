"""把 work/year_stills 里的定格图按时间顺序拼成一张联系表，每格左上角标秒数，用来一眼扫过各镜的构图。

    python -I -X utf8 tools/year_sheet.py [每行张数，默认 6]
输出构建目录的 work/year_sheet.jpg
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import BUILD  # noqa: E402


def main() -> None:
    cols = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    files = sorted((BUILD / "work" / "year_stills").glob("t*.png"))
    if not files:
        sys.exit("没有定格图")
    w, h = 1920 // cols, 1080 // cols
    rows = (len(files) + cols - 1) // cols
    sheet = Image.new("RGB", (w * cols, h * rows), (0, 0, 0))
    try:
        font = ImageFont.truetype(str(Path(__file__).resolve().parents[1] / "assets" / "fonts" / "CascadiaMono.ttf"), 15)
    except OSError:
        font = ImageFont.load_default()
    draw = ImageDraw.Draw(sheet)
    for i, f in enumerate(files):
        im = Image.open(f).convert("RGB").resize((w, h), Image.LANCZOS)
        x, y = (i % cols) * w, (i // cols) * h
        sheet.paste(im, (x, y))
        draw.text((x + 4, y + 3), f.stem[1:], fill=(255, 220, 120), font=font)
    out = BUILD / "work" / "year_sheet.jpg"
    sheet.save(out, quality=88)
    print(out, f"{len(files)} 张")


if __name__ == "__main__":
    main()
