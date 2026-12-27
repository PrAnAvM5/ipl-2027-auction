"""Makes the app's own sounds: public/sounds/*.mp3. Every note and noise is made here, so nobody else holds rights to them.

Usage: python3 scripts/sounds/make.py   (needs numpy and ffmpeg)
"""
import pathlib
import subprocess

import numpy as np

SR = 44100
OUT = pathlib.Path("public/sounds")
rng = np.random.default_rng(2027)
N = {n: 440 * 2 ** ((i - 9) / 12) for i, n in enumerate("C Cs D Ds E F Fs G Gs A As B".split())}


def hz(note):  # "D4"
    return N[note[:-1]] * 2 ** (int(note[-1]) - 4)


def band(x, low, high):
    f = np.fft.rfft(x)
    w = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(f / (1 + (low / np.maximum(w, 1)) ** 4) / (1 + (w / high) ** 4), len(x))


def envelope(n, attack, release, sustain=1.0, decay=0.12):
    t = np.arange(n) / SR
    e = np.minimum(t / attack, 1) * (sustain + (1 - sustain) * np.exp(-t / decay))
    return e * np.clip((n / SR - t) / release, 0, 1) ** 1.5


def brass(f, seconds, bright=1.0):
    """Three slightly out-of-tune players; every note opens up and closes like a real horn."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    swell = np.minimum(t / 0.05, 1) * (0.55 + 0.45 * np.exp(-t / 0.25))
    for cents in (-7, 0, 6):
        pitch = f * 2 ** (cents / 1200) * (1 - 0.03 * np.exp(-t / 0.018)) * (1 + 0.004 * np.sin(2 * np.pi * 5.4 * t) * np.clip((t - 0.25) * 4, 0, 1))
        phase = 2 * np.pi * np.cumsum(pitch) / SR + rng.random() * 6
        for k in range(1, int(min(24, 9000 / f)) + 1):
            out += np.sin(k * phase) / k * np.exp(-k * f / (2600 * bright * (0.25 + swell)))
    return out * envelope(n, 0.018, 0.07, 0.8)


def low_drum(seconds=0.5):  # the deep side of a dhol
    t = np.arange(int(seconds * SR)) / SR
    x = np.sin(2 * np.pi * (84 * t + 6 * (1 - np.exp(-t / 0.035)))) * np.exp(-t / 0.16)
    slap = band(rng.normal(size=len(t)), 300, 2500) * np.exp(-t / 0.008)
    return np.tanh(2.2 * x + 0.8 * slap)


def high_drum(seconds=0.16, accent=1.0):  # the stick on the thin side
    t = np.arange(int(seconds * SR)) / SR
    ring = sum(np.sin(2 * np.pi * f * t) * a for f, a in ((395, 1), (631, 0.6), (905, 0.4))) * np.exp(-t / 0.03)
    return accent * (0.6 * ring + 1.4 * band(rng.normal(size=len(t)), 1500, 8000) * np.exp(-t / 0.014))


def clap(seconds=0.25):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for late in (0, 0.011, 0.019, 0.03):
        d = t - late
        x += np.where(d > 0, np.exp(-np.maximum(d, 0) / (0.05 if late == 0.03 else 0.006)), 0)
    return band(rng.normal(size=n), 900, 3800) * x * 1.6


def crowd(seconds, rise, fall):
    """A stadium: a wash of noise with many separate voices in it."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    x = 0.7 * band(rng.normal(size=n), 350, 1900) + 0.25 * band(rng.normal(size=n), 1800, 5000)
    for _ in range(70):
        f = rng.uniform(230, 620)
        start, length = rng.uniform(0, seconds * 0.7), rng.uniform(0.5, 1.4)
        d = np.clip((t - start) / length, 0, 1)
        voice = np.sin(2 * np.pi * np.cumsum(f * (1 + 0.25 * np.sin(np.pi * d) + 0.012 * np.sin(2 * np.pi * rng.uniform(4, 7) * t))) / SR)
        x += 0.09 * np.tanh(2.5 * voice) * np.sin(np.pi * d) ** 0.7
    return x * np.clip(t / rise, 0, 1) ** 1.5 * np.clip((seconds - t) / fall, 0, 1) ** 1.6


def bell(f, seconds, volume=1.0):
    t = np.arange(int(seconds * SR)) / SR
    return volume * sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / (seconds * d)) for r, a, d in ((1, 1, 0.3), (2, 0.45, 0.2), (3.01, 0.2, 0.12), (5.4, 0.08, 0.05))) * np.minimum(t / 0.003, 1)


def wood(seconds=0.35):  # the hammer
    t = np.arange(int(seconds * SR)) / SR
    x = sum(a * np.sin(2 * np.pi * f * t) * np.exp(-t / d) for f, a, d in ((182, 1, 0.05), (415, 0.8, 0.03), (873, 0.5, 0.018), (1480, 0.3, 0.01)))
    return np.tanh(2 * (x + 0.9 * band(rng.normal(size=len(t)), 700, 6000) * np.exp(-t / 0.004)))


class Mix:
    def __init__(self, seconds):
        self.x = np.zeros((int(seconds * SR), 2))
        self.wet = np.zeros_like(self.x)

    def add(self, sound, at, volume, pan=0.0, room=0.15):
        i = int(at * SR)
        s = sound[: max(0, len(self.x) - i), None] * volume * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * 1.41
        self.x[i : i + len(s)] += s
        self.wet[i : i + len(s)] += s * room

    def save(self, name, hall=1.1, peak=0.89):
        n = int(hall * SR)
        t = np.arange(n) / SR
        size = 2 ** int(np.ceil(np.log2(len(self.x) + n)))
        out = self.x.copy()
        for c in (0, 1):  # a big open ground, different left and right
            tail = band(rng.normal(size=n), 250, 5200) * np.exp(-t / (hall / 5)) * np.minimum(t / 0.012, 1)
            tail /= np.sqrt((tail**2).sum())
            out[:, c] += np.fft.irfft(np.fft.rfft(self.wet[:, c], size) * np.fft.rfft(tail, size), size)[: len(out)]
        for c in (0, 1):  # nothing below what a speaker can play
            out[:, c] = band(out[:, c], 45, 16000)
        out = np.tanh(out / np.percentile(np.abs(out), 99.7) * 0.95)
        out *= peak / np.abs(out).max()
        out[-int(0.05 * SR) :] *= np.linspace(1, 0, int(0.05 * SR))[:, None]
        OUT.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-b:a", "96k", str(OUT / f"{name}.mp3")], input=out.astype("<f4").tobytes(), check=True)
        return out


# The walk-out: two bars of drums, a call and its answer from the horns, and a last chord into the crowd.
BEAT = 60 / 126
CALL = [("D4", 0, 0.7), ("A4", 0.75, 0.7), ("G4", 1.5, 0.45), ("A4", 2, 0.9), ("C5", 3, 0.45), ("A4", 3.5, 0.45)]
ANSWER = [("D4", 4, 0.7), ("A4", 4.75, 0.7), ("C5", 5.5, 0.45), ("D5", 6, 0.9), ("F5", 7, 0.45), ("E5", 7.5, 0.45)]
LAST = [("D5", 8, 3.2)]
UNDER = {"D4": "A3", "A4": "F4", "G4": "D4", "C5": "G4", "D5": "A4", "F5": "C5", "E5": "C5"}


def walk_out():
    m = Mix(11.6)
    m.add(crowd(11.4, 2.5, 3.2), 0, 0.16, room=0.3)
    for bar in range(5):
        for step, kind in enumerate("L.hhL.h.L.hhLhLh" if bar < 4 else "L......."):
            at = (bar * 4 + step * 0.25) * BEAT + (0.012 if step % 2 else 0)
            if kind == "L":
                m.add(low_drum(), at, 0.4, room=0.1)
            if kind == "h":
                m.add(high_drum(accent=0.7 + 0.3 * (step % 4 == 2)), at, 0.26, pan=0.3)
            if kind == "." and step % 2 and bar < 4:
                m.add(high_drum(0.08, 0.35), at, 0.2, pan=-0.35)
        if bar < 4:
            for b in (1, 3):
                m.add(clap(), (bar * 4 + b) * BEAT, 0.3, room=0.5)
    for step in range(8):  # a roll into the last chord
        m.add(high_drum(accent=0.4 + step * 0.08), (15 + step / 8) * BEAT, 0.24)
    for note, at, beats in CALL + ANSWER + LAST:
        s, when = beats * BEAT + 0.08, (at + 8) * BEAT
        m.add(brass(hz(note), s), when, 0.19, pan=-0.2, room=0.35)
        m.add(brass(hz(UNDER[note]), s, 0.8), when, 0.13, pan=0.3, room=0.35)
        m.add(brass(hz(note) / 2, s, 0.7), when, 0.08, room=0.3)
    for f in ("D2", "D3", "A3", "D4", "Fs4"):
        m.add(brass(hz(f), 3.2 * BEAT, 0.9), 16 * BEAT, 0.075, room=0.4)
    for bar, root in enumerate(("D2", "D2", "D2", "C2")):
        for b in (0, 1.5, 2.5, 3):
            m.add(brass(hz(root), 0.4 * BEAT + 0.1, 0.35), (bar * 4 + b) * BEAT, 0.2, room=0.05)
    return m.save("walk-out", 1.8)


def bid():
    m = Mix(0.5)
    m.add(wood(0.2), 0, 0.25)
    m.add(bell(hz("D5"), 0.4), 0, 0.4)
    m.add(bell(hz("A5"), 0.4), 0.07, 0.45)
    return m.save("bid", 0.4)


def tick():
    m = Mix(0.14)
    m.add(wood(0.12), 0, 0.5, room=0.05)
    return m.save("tick", 0.2, 0.7)


def next_up():
    m = Mix(1.5)
    for step in range(6):
        m.add(high_drum(accent=0.4 + step * 0.1), step * 0.055, 0.3)
    m.add(low_drum(), 0.34, 0.6)
    for note, at, s in (("A4", 0.34, 0.16), ("D5", 0.5, 0.6)):
        m.add(brass(hz(note), s), at, 0.16, room=0.4)
        m.add(brass(hz(UNDER[note]), s, 0.8), at, 0.1, pan=0.3, room=0.4)
    return m.save("next", 1.0)


def sold():
    m = Mix(3.6)
    m.add(wood(), 0, 0.8, room=0.35)
    m.add(wood(), 0.2, 0.9, room=0.4)
    m.add(crowd(3.3, 0.25, 2.3), 0.28, 0.3, room=0.3)
    m.add(low_drum(), 0.45, 0.4)
    for notes, at, s in ((("D4", "A4", "D5"), 0.45, 0.14), (("D4", "A4", "D5"), 0.62, 0.14), (("D4", "Fs4", "A4", "D5", "Fs5"), 0.79, 1.1)):
        for i, n in enumerate(notes):
            m.add(brass(hz(n), s), at, 0.1, pan=(i - 1.5) / 4, room=0.4)
    for i in range(9):
        m.add(clap(), 1.1 + i * 0.17 + rng.uniform(-0.03, 0.03), 0.14, pan=rng.uniform(-0.8, 0.8), room=0.5)
    return m.save("sold", 1.6)


def unsold():
    m = Mix(1.7)
    for i, (note, at, s) in enumerate((("A4", 0, 0.28), ("Gs4", 0.3, 0.28), ("G4", 0.6, 0.75))):
        m.add(brass(hz(note), s, 0.55), at, 0.2, room=0.35)
        m.add(brass(hz(note) / 2, s, 0.5), at, 0.12, room=0.3)
    m.add(low_drum(), 0.6, 0.4)
    return m.save("unsold", 1.0, 0.75)


if __name__ == "__main__":
    for make in (walk_out, bid, tick, next_up, sold, unsold):
        x = make()
        print(f"{make.__name__}: {len(x) / SR:.1f} s, loudness {20 * np.log10(np.sqrt((x**2).mean())):.0f} dB")
