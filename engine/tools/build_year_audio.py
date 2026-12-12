"""年度短片的声音：成曲 + 程序合成的键盘声、转场音效和正片里的事件音效。

    node tools/render_year.mjs --keys          先导出键盘声的时刻表（来自 script.json 里的打字时间）
    python -I -X utf8 tools/build_year_audio.py

- 键盘声：每敲一个字符一下，汉字按拼音多两下，空格和回车更沉；每一下的音色和轻重略有不同。
- 过渡：钻进窗口和退出窗口各一道气流声，日期倒回时一段颤动的回卷声。
- 正片：立项时一道短气流加一点碎响，事件并入时很轻的一下碎响，装上工具时气流加低频，爆发时一声低沉的闷响。
  都不带音高，不和曲子的调性冲突；音量压在曲子下面。
- 片尾：数字滚动时一串细响；画面受干扰时断续的电流声；大字砸实时一声闷响；断电前「滴」一声，
  断电那一刻曲子收住，只剩显像管关机的啸叫下滑和一下低频。
输出构建目录的 out/year_audio.wav，长度等于全片。
"""
from __future__ import annotations

import json
import os
import sys
import wave
from pathlib import Path

import numpy as np
from scipy import signal

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import BUILD, ROOT  # noqa: E402
SR = 48000
FX_PEAK = 0.42  # 事件音效一路的峰值（曲子的峰值约 0.89）
rng = np.random.default_rng(1216)


def load(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        if w.getframerate() != SR or w.getsampwidth() != 2:
            sys.exit("成曲需要 48 kHz、16 位 PCM 的 WAV")
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32).reshape(-1, w.getnchannels()) / 32768.0
    return x if x.shape[1] == 2 else np.repeat(x, 2, axis=1)


def band(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    sos = signal.butter(2, [lo, hi], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def click(kind: str) -> np.ndarray:
    """一下按键：高频的脆响加一点低频的触底声。"""
    n = int(SR * 0.09)
    t = np.arange(n) / SR
    tone = {"key": 1.0, "space": 0.72, "enter": 0.6}[kind] * rng.uniform(0.9, 1.12)
    hi = band(rng.standard_normal(n), 1800 * tone, 5200 * tone) * np.exp(-t / 0.006)
    body = band(rng.standard_normal(n), 240 * tone, 900 * tone) * np.exp(-t / 0.016)
    thock = np.sin(2 * np.pi * 150 * tone * t) * np.exp(-t / 0.02)
    gain = {"key": 1.0, "space": 1.25, "enter": 1.5}[kind] * rng.uniform(0.75, 1.1)
    y = (0.55 * hi + 0.5 * body + 0.3 * thock) * gain
    if kind == "enter":  # 回车抬起时还有轻轻的一下
        k = int(SR * 0.085)
        tail = band(rng.standard_normal(n), 1500, 4200) * np.exp(-t / 0.005) * 0.25
        y = np.concatenate([y, np.zeros(k)])
        y[k:k + n] += tail
    return y.astype(np.float32)


def place(mix: np.ndarray, y: np.ndarray, t: float, gain: float, pan: float = 0.0) -> None:
    i = int(round(t * SR))
    if i < 0 or i >= len(mix):
        return
    y = y[: len(mix) - i]
    mix[i:i + len(y), 0] += y * gain * (1 - 0.5 * max(pan, 0))
    mix[i:i + len(y), 1] += y * gain * (1 + 0.5 * min(pan, 0))


def whoosh(dur: float) -> np.ndarray:
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    y = np.zeros(n)
    for k in range(6):  # 扫频：分段滤波后叠加，频带一路上行
        seg = band(x, 300 + 500 * k, 900 + 1100 * k)
        y += seg * np.exp(-((t / dur - (0.35 + 0.11 * k)) ** 2) / 0.02)
    return (y * (t / dur) ** 2 * 0.5).astype(np.float32)


def _reverb_ir(dur: float = 2.6) -> np.ndarray:
    """一个大空间的混响：两路互不相同的衰减噪声，高频衰减得快。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    ir = np.stack([rng.standard_normal(n), rng.standard_normal(n)], axis=1) * np.exp(-t / 0.75)[:, None]
    sos = signal.butter(2, 5200, btype="low", fs=SR, output="sos")
    ir = signal.sosfilt(sos, ir, axis=0)
    ir[: int(SR * 0.012)] *= 0.0  # 预延迟
    return (ir / np.sqrt((ir ** 2).sum(axis=0))).astype(np.float32)


IR = _reverb_ir()


def wet(y: np.ndarray, amount: float = 0.5, pan: float = 0.0) -> np.ndarray:
    """单声道的音效 → 立体声，带空间感的尾音。"""
    dry = np.stack([y * (1 - 0.5 * max(pan, 0)), y * (1 + 0.5 * min(pan, 0))], axis=1)
    tail = np.stack([signal.fftconvolve(y, IR[:, 0]), signal.fftconvolve(y, IR[:, 1])], axis=1)
    out = np.zeros((len(tail), 2), np.float32)
    out[: len(dry)] += dry * (1 - 0.35 * amount)
    out += tail * amount * 0.9
    return out.astype(np.float32)


def shimmer(dur: float = 0.9, bright: float = 1.0) -> np.ndarray:
    """细碎的闪光：很多个极短的高频小颗粒，先密后疏。听起来是一片亮，不是一个音。"""
    n = int(SR * dur)
    y = np.zeros(n)
    count = int(46 * dur * bright)
    for _ in range(count):
        at = int(n * rng.beta(1.2, 3.2) * 0.9)
        g = int(SR * rng.uniform(0.012, 0.05))
        f = rng.uniform(4200, 11000)
        tt = np.arange(g) / SR
        grain = np.sin(2 * np.pi * f * tt + rng.uniform(0, 6.28)) * np.hanning(g) * rng.uniform(0.25, 1.0)
        y[at:at + g] += grain[: n - at]
    return (y * 0.22).astype(np.float32)


def airpass(dur: float = 0.8, rise: bool = True) -> np.ndarray:
    """一道掠过的气流：带通噪声，中心频率滑动，头尾收干净。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    u = t / dur
    y = np.zeros(n)
    for k in range(7):
        c = (0.12 + 0.13 * k) if rise else (0.9 - 0.13 * k)
        seg = band(x, 260 + 620 * k, 700 + 1250 * k)
        y += seg * np.exp(-((u - c) ** 2) / 0.016)
    env = np.sin(np.pi * np.clip(u, 0, 1)) ** 1.5
    return (y * env * 0.42).astype(np.float32)


def boom(dur: float = 2.4, low: float = 40.0, body_gain: float = 1.0) -> np.ndarray:
    """低沉的一声：下滑的超低音加一层闷的轰隆，起音不带咔哒。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    freq = low + 70 * np.exp(-t / 0.07)
    sub = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-t / 0.6)
    sos = signal.butter(2, 240, btype="low", fs=SR, output="sos")
    rumble = signal.sosfilt(sos, rng.standard_normal(n)) * np.exp(-t / 0.9) * 2.2
    return ((sub * body_gain + rumble * 0.5) * np.minimum(1, t / 0.006)).astype(np.float32)


def swell(dur: float = 1.2) -> np.ndarray:
    """爆发前的吸气：由弱到强的气流和闪光，最后一刻收住。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    y = band(rng.standard_normal(n), 500, 6000) * (t / dur) ** 3 * 0.35
    y += shimmer(dur, 1.6)[::-1] * (t / dur) ** 1.5
    y[-int(SR * 0.02):] *= np.linspace(1, 0, int(SR * 0.02))
    return y.astype(np.float32)


def put(mix: np.ndarray, y2: np.ndarray, t: float, gain: float) -> None:
    i = int(round(t * SR))
    if i < 0:
        y2, i = y2[-i:], 0
    if i >= len(mix):
        return
    y2 = y2[: len(mix) - i]
    mix[i:i + len(y2)] += y2 * gain


def ticks(dur: float) -> np.ndarray:
    """数字滚动：一串很轻的细响，开头密，越到后面越疏。"""
    n = int(SR * dur)
    y = np.zeros(n + int(SR * 0.05))
    u, k = 0.0, 0
    while u < 1:
        g = int(SR * 0.012)
        tt = np.arange(g) / SR
        f = 3200 + 900 * (k % 3)
        y[int(u * n):int(u * n) + g] += np.sin(2 * np.pi * f * tt) * np.exp(-tt / 0.003) * (0.6 + 0.4 * (k % 2))
        u += (0.016 + 0.11 * u ** 2.2) / dur
        k += 1
    return (y * 0.5).astype(np.float32)


def static(dur: float, harsh: float = 1.0) -> np.ndarray:
    """画面干扰：断断续续的电流声，夹着几下跳变的低音。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    gate = np.repeat(rng.random(n // 420 + 1) < 0.5, 420)[:n].astype(np.float64)
    gate = signal.sosfilt(signal.butter(1, 900, btype="low", fs=SR, output="sos"), gate)
    hiss = band(rng.standard_normal(n), 1800, 9000) * gate
    step = np.repeat(rng.choice([55.0, 82.0, 110.0, 164.0], n // 2400 + 1), 2400)[:n]
    buzz = np.sign(np.sin(2 * np.pi * np.cumsum(step) / SR)) * np.repeat(rng.random(n // 2400 + 1) < 0.6, 2400)[:n]
    buzz = signal.sosfilt(signal.butter(2, 1400, btype="low", fs=SR, output="sos"), buzz)
    env = np.minimum(1, t / 0.01) * np.minimum(1, (dur - t) / 0.01) * (0.45 + 0.55 * t / dur)
    return ((0.5 * hiss + 0.22 * buzz * harsh) * env).astype(np.float32)


def beep(freq: float = 1000.0, dur: float = 0.14) -> np.ndarray:
    """「滴」的一声：干净的短音，头尾各收几毫秒，不带尾音。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    y = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * freq * 2 * t)
    return (y * np.minimum(1, t / 0.004) * np.minimum(1, (dur - t) / 0.008) * 0.5).astype(np.float32)


def poweroff(dur: float = 0.9) -> np.ndarray:
    """显像管断电：高频的啸叫迅速下滑，一下低频，再一点点残余的电流声。"""
    n = int(SR * dur)
    t = np.arange(n) / SR
    f = 60 + 11000 * np.exp(-t / 0.055)
    whine = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.16) * 0.5
    thump = np.sin(2 * np.pi * np.cumsum(46 + 90 * np.exp(-t / 0.03)) / SR) * np.exp(-t / 0.22)
    crack = band(rng.standard_normal(n), 900, 7000) * np.exp(-t / 0.012) * 0.8
    fizz = band(rng.standard_normal(n), 2500, 8000) * np.exp(-t / 0.2) * 0.06
    return ((whine + thump + crack + fizz) * np.minimum(1, t / 0.002)).astype(np.float32)


def rewind(dur: float) -> np.ndarray:
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = band(rng.standard_normal(n), 500, 3800)
    flutter = 0.55 + 0.45 * np.sin(2 * np.pi * (26 - 14 * t / dur) * t)
    env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 0.7
    return (x * flutter * env * 0.3).astype(np.float32)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    script = json.loads((ROOT / "design" / "year" / "script.json").read_text(encoding="utf-8"))
    meta = json.loads((BUILD / "work" / "year_keys.json").read_text(encoding="utf-8"))
    marks, keys = meta["marks"], meta["keys"]
    n = int(round(marks["duration"] * SR))
    mix = np.zeros((n, 2), np.float32)
    if script.get("music") and (ROOT / script["music"]).exists():
        music = load(ROOT / script["music"])
        m = min(n, len(music))
        mix[:m] = music[:m] * 0.89
    else:
        print("没有成曲：只合成键盘声和音效")

    for k in keys:
        place(mix, click(k["kind"]), k["t"], 0.2, rng.uniform(-0.25, 0.25))
    # 字符化成光粒：气流声在重击那一拍收住
    w = whoosh(marks["bloom"] - marks["dissolve"] + 0.15)
    put(mix, wet(w, 0.45), marks["dissolve"], 0.5)
    put(mix, wet(shimmer(1.2, 1.6)[::-1].copy(), 0.7), marks["bloom"] - 1.2, 0.4)
    # 日期倒回
    if "rewind" in marks:
        a, b = marks["rewind"]
        place(mix, rewind(b - a), a, 0.33)

    # 退出窗口：气流声从重击那一拍向后收
    if "coda" in marks:
        put(mix, wet(whoosh(1.0)[::-1].copy(), 0.5), marks["coda"], 0.45)
    # 正片里的事件。每一类都带空间混响，音量压在曲子下面。单独混成一路，限到固定的峰值后再并入，曲子的音量不被它拉低
    main, mix = mix, np.zeros_like(mix)
    count = {}
    for e in meta.get("sfx", []):
        kind, t = e["kind"], e["t"]
        count[kind] = count.get(kind, 0) + 1
        pan = float(rng.uniform(-0.35, 0.35))
        if kind == "merge":  # 一粒光并入：很轻的一片闪光
            put(mix, wet(shimmer(0.35, 0.8 if not e.get("small") else 0.5), 0.6, pan), t - 0.02, 0.5 if not e.get("small") else 0.3)
        elif kind == "born":  # 新彗星追上来：气流掠过，到位时一片闪光
            put(mix, wet(airpass(0.9), 0.45, pan), t - 0.85, 0.5)
            put(mix, wet(shimmer(0.8, 1.2), 0.7, pan), t - 0.03, 0.5)
            put(mix, wet(boom(1.2, 58, 0.5), 0.3), t, 0.16)
        elif kind == "impact":  # 最亮的那颗冲出来
            put(mix, wet(swell(1.1), 0.5), t - 1.1, 0.75)
            put(mix, wet(boom(3.0, 36), 0.45), t, 0.62)
            put(mix, wet(shimmer(1.6, 1.8), 0.8), t, 0.6)
        elif kind == "shock":  # 装上工具：一道气流从近处扫过，带一点低频
            put(mix, wet(airpass(0.9, rise=False), 0.5, -pan), t, 0.5)
            put(mix, wet(boom(1.1, 50, 0.7), 0.35), t, 0.2)
        elif kind == "gather":  # 汇入：闪光越来越密
            d = max(0.6, e.get("t1", t + 2) - t)
            put(mix, wet(shimmer(d, 2.2)[::-1].copy(), 0.7), t, 0.55)
            put(mix, wet(airpass(d, rise=True), 0.4), t, 0.3)
        elif kind == "nova":  # 爆发
            k = min(1.0, e.get("k", 1) * 0.8 + 0.2)
            put(mix, wet(boom(3.2, 34), 0.5), t, 0.6 * k)
            put(mix, wet(shimmer(2.2, 2.4), 0.85), t + 0.02, 0.65 * k)
            put(mix, wet(airpass(1.4, rise=False), 0.6), t, 0.35 * k)
    fx_peak = float(np.abs(mix).max()) or 1.0
    mix = np.tanh(mix / fx_peak * 1.6) / np.tanh(1.6) * min(fx_peak, FX_PEAK)
    print("事件音效", count, f"原始峰值 {fx_peak:.2f} → 限到 {min(fx_peak, FX_PEAK):.2f}")
    mix = main + mix

    # 片尾：数字滚动、画面干扰、大字砸实
    if "roll" in marks:
        a, b = marks["roll"]
        place(mix, ticks(b - a), a, 0.2, 0.1)
    if "lock" in marks:
        put(mix, wet(static(marks["lock"] - marks["glitch"]), 0.25), marks["glitch"], 0.34)
        for a, d in marks.get("bursts", []):
            put(mix, wet(static(d + 0.03, 0.6), 0.2), a, 0.22)
        put(mix, wet(boom(3.0, 36), 0.5), marks["lock"], 0.6)
        put(mix, wet(airpass(0.7, rise=False), 0.5), marks["lock"], 0.3)
        put(mix, wet(shimmer(1.4, 1.6), 0.8), marks["lock"] + 0.02, 0.3)
    if "off" in marks:
        # 断电：先「滴」一声，断电那一刻曲子和所有声音一起收住，只留关机的声音
        off = marks["off"]
        place(mix, static(0.1, 0.5), off - 0.1, 0.25)
        cut = int(off * SR)
        fade = int(SR * 0.025)
        mix[cut - fade:cut] *= np.linspace(1, 0, fade)[:, None]
        mix[cut:] = 0
        place(mix, beep(), off - 0.26, 0.34)
        put(mix, wet(poweroff(), 0.12), off, 0.6)
    else:
        # 切黑那一刻声音收住：最后三分之一秒收到无声
        cut = int(marks.get("black", marks["duration"]) * SR)
        fade = int(SR * 0.33)
        mix[cut - fade:cut] *= np.linspace(1, 0, fade)[:, None]
        mix[cut:] = 0
    peak = float(np.abs(mix).max())
    if peak > 0.98:
        mix *= 0.98 / peak
    out = BUILD / "out" / "year_audio.wav"
    out.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out), "wb") as wv:
        wv.setnchannels(2)
        wv.setsampwidth(2)
        wv.setframerate(SR)
        wv.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())
    print(f"键盘声 {len(keys)} 下，峰值 {peak:.2f}，时长 {n / SR:.2f} 秒 → {out}")


if __name__ == "__main__":
    main()
