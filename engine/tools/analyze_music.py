"""分析成曲：速度与节拍网格、小节起点、逐小节能量、段落边界、最强的几下重击、明显的静音。

输出 data/music_analysis.json，并画一张能量与节拍图（构建目录 work/music.png）供核对。
用法：python -I tools/analyze_music.py <音乐文件.wav>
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


def load(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as w:
        sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        sys.exit("只支持 16 位 PCM 的 WAV")
    x = np.frombuffer(raw, "<i2").astype(np.float32).reshape(-1, ch) / 32768.0
    return x.mean(axis=1), sr


def stft_mag(x: np.ndarray, sr: int, hop: int, nfft: int) -> np.ndarray:
    _, _, z = signal.stft(x, sr, nperseg=nfft, noverlap=nfft - hop, boundary=None, padded=False)
    return np.abs(z)


def onset_envelope(mag: np.ndarray) -> np.ndarray:
    lm = np.log1p(100 * mag)
    flux = np.maximum(0, np.diff(lm, axis=1)).sum(axis=0)
    flux = np.concatenate([[0], flux])
    flux -= signal.medfilt(flux, 31)  # 去掉缓慢变化的部分
    return np.maximum(flux, 0)


def fit_grid(on: np.ndarray, fps: float, bpm0: float, t0: float, t1: float) -> tuple[float, float, float]:
    """在 bpm0 附近找使节拍点上起音强度平均最大的（速度, 相位）。"""
    best = (-1.0, bpm0, 0.0)
    lo, hi = int(t0 * fps), int(t1 * fps)
    for bpm in np.arange(bpm0 - 1.5, bpm0 + 1.5, 0.01):
        per = 60.0 / bpm
        for ph in np.arange(0, per, 0.004):
            t = np.arange(ph, t1, per)
            idx = np.round(t * fps).astype(int)
            idx = idx[(idx >= lo + 1) & (idx < hi - 1)]
            v = np.maximum(np.maximum(on[idx - 1], on[idx]), on[idx + 1]).mean()
            if v > best[0]:
                best = (v, bpm, ph)
    return best


def chroma_at(mag: np.ndarray, freqs: np.ndarray, frames: list[tuple[int, int]]) -> np.ndarray:
    valid = (freqs > 60) & (freqs < 4000)
    pc = np.round(12 * np.log2(freqs[valid] / 440.0)).astype(int) % 12
    out = []
    for a, b in frames:
        e = mag[valid, a:max(a + 1, b)].mean(axis=1)
        c = np.bincount(pc, weights=e, minlength=12)
        out.append(c / (np.linalg.norm(c) + 1e-9))
    return np.array(out)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    src = Path(sys.argv[1])
    x, sr = load(src)
    dur = len(x) / sr
    hop, nfft = 256, 2048
    mag = stft_mag(x, sr, hop, nfft)
    fps = sr / hop
    on = onset_envelope(mag)
    freqs = np.fft.rfftfreq(nfft, 1 / sr)

    # 速度：起音包络自相关，60–180 拍/分
    a = on - on.mean()
    ac = np.correlate(a, a, mode="full")[len(a) - 1:]
    lags = np.arange(len(ac)) / fps
    rng = (lags > 60 / 180) & (lags < 60 / 60)
    bpm0 = 60 / lags[rng][np.argmax(ac[rng])]
    score, bpm, phase = fit_grid(on, fps, bpm0, 2.0, dur - 2.0)
    per = 60 / bpm
    beats = np.arange(phase, dur, per)

    # 小节起点：和声变化最集中的拍位（模 4）
    bf = [(int(b * fps), int((b + per) * fps)) for b in beats]
    chroma = chroma_at(mag, freqs, bf)
    chg = np.concatenate([[0], 1 - np.sum(chroma[1:] * chroma[:-1], axis=1)])
    low = (freqs > 30) & (freqs < 150)
    low_e = np.array([mag[low, a_:max(a_ + 1, b_)].mean() for a_, b_ in bf])
    mod_score = [float(chg[m::4].mean() + 0.5 * low_e[m::4].mean() / (low_e.mean() + 1e-9) * chg.mean()) for m in range(4)]
    down = int(np.argmax(mod_score))

    # 逐小节能量
    rms_hop = 1024
    rms = np.sqrt(np.convolve(x ** 2, np.ones(rms_hop) / rms_hop, mode="same")[::rms_hop] + 1e-12)
    rms_db = 20 * np.log10(rms)
    rfps = sr / rms_hop
    bars = []
    for k, i0 in enumerate(range(down, len(beats) - 4, 4)):
        t0, t1 = beats[i0], beats[i0 + 4]
        seg = rms_db[int(t0 * rfps):int(t1 * rfps)]
        lo_ = mag[low, int(t0 * fps):int(t1 * fps)].mean()
        hi_ = mag[(freqs > 3000) & (freqs < 10000), int(t0 * fps):int(t1 * fps)].mean()
        bars.append({"bar": k, "t": round(float(t0), 3), "db": round(float(seg.mean()), 1),
                     "low": round(float(20 * np.log10(lo_ + 1e-9)), 1), "high": round(float(20 * np.log10(hi_ + 1e-9)), 1),
                     "change": round(float(chg[i0]), 3)})
    # 段落边界：相邻 2 小节平均能量的跳变
    db = np.array([b["db"] for b in bars])
    sm = np.convolve(db, np.ones(2) / 2, mode="same")
    jumps = [(i, float(sm[i] - sm[i - 1])) for i in range(1, len(sm))]
    sections = sorted(jumps, key=lambda j: -abs(j[1]))[:14]
    sections = sorted(sections)

    # 最强的重击与静音
    pk, _ = signal.find_peaks(on, distance=int(fps * 0.4))
    top = sorted(pk, key=lambda i: -on[i])[:16]
    hits = sorted([(round(i / fps, 3), round(float(on[i] / on.max()), 3)) for i in top])
    quiet = rms_db < (np.percentile(rms_db, 95) - 30)
    gaps = []
    i = 0
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]:
                j += 1
            if (j - i) / rfps >= 0.12:
                gaps.append((round(i / rfps, 2), round(j / rfps, 2)))
            i = j
        else:
            i += 1

    res = {
        "_说明": "由 tools/analyze_music.py 生成。t(第 b 小节第 k 拍, k 从 1 起) = phase + (downbeat_mod4 + 4*b + k - 1) * beat_sec",
        "source": src.name, "duration": round(dur, 3), "bpm": round(float(bpm), 3), "beat_sec": per,
        "phase": round(float(phase), 4), "grid_score": round(float(score), 3), "downbeat_mod4": down,
        "first_bar_t": round(float(beats[down]), 3), "hits": hits, "quiet_gaps": gaps,
        "section_jumps": [{"bar": i, "t": bars[i]["t"], "delta_db": round(d, 1)} for i, d in sections],
        "bars": bars,
    }
    out = ROOT / "data" / "music_analysis.json"
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
    print(f"时长 {dur:.2f} 秒  速度 {bpm:.2f} 拍/分（初估 {bpm0:.1f}）  相位 {phase:.3f}  网格得分 {score:.3f}  小节起点拍位 {down}  首小节 {beats[down]:.3f} 秒")
    print("最强起音（秒, 相对强度）:", hits)
    print("静音段:", gaps)
    print("能量跳变:", [(b['bar'], b['t'], b['delta_db']) for b in res["section_jumps"]])

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(3, 1, figsize=(22, 9), sharex=True)
    tt = np.arange(len(rms_db)) / rfps
    ax[0].plot(tt, rms_db, lw=0.6)
    ax[0].set_ylabel("RMS dB")
    for b in bars:
        ax[0].axvline(b["t"], color="0.85", lw=0.5, zorder=0)
    for s in res["section_jumps"]:
        ax[0].axvline(s["t"], color="r", lw=1)
    ax[1].plot(np.arange(len(on)) / fps, on, lw=0.4)
    for h, _ in hits:
        ax[1].axvline(h, color="orange", lw=0.8)
    ax[1].set_ylabel("onset")
    ax[2].bar([b["t"] for b in bars], [b["db"] for b in bars], width=per * 3.6, align="edge", color="tab:blue", label="db")
    ax[2].plot([b["t"] for b in bars], [b["low"] - 20 for b in bars], color="g", label="low-20")
    ax[2].plot([b["t"] for b in bars], [b["high"] for b in bars], color="m", label="high")
    ax[2].legend()
    ax[2].set_xticks(np.arange(0, dur, 5))
    ax[2].set_xlabel("seconds")
    plt.tight_layout()
    BUILD.joinpath("work").mkdir(parents=True, exist_ok=True)
    fig.savefig(BUILD / "work" / "music.png", dpi=70)
    print(BUILD / "work" / "music.png")


if __name__ == "__main__":
    main()
