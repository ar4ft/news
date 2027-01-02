"""Scene plates for Video News: diagrams drawn with Pillow, animated per frame.

A beat may carry an optional ``scene`` object (see docs/video-news.md). Scenes
are drawn over the usual image plate in the upper-middle safe area, above the
kinetic captions. Malformed scene data validates to ``None`` and the beat
falls back to the plain image plate — a bad scene must never crash a render.
"""
from __future__ import annotations

import math
import re

try:
    from PIL import Image, ImageDraw
except ImportError:  # validation must run where Pillow is absent (Pages deploy tests)
    Image = ImageDraw = None

TEAL = (18, 103, 115)
ACCENT = (255, 214, 92)
WHITE = (255, 255, 255)
MUTED = (205, 220, 224)
PANEL = (8, 24, 30, 205)
BAR_COLORS = [ACCENT, (94, 200, 190), (255, 150, 90), (150, 170, 255), (240, 140, 190), (170, 220, 140)]

SCENE_TYPES = ("image", "stat", "chart", "timeline", "flow", "quote", "type")


def _text(v, limit):
    if not isinstance(v, str):
        return None
    v = re.sub(r"\s+", " ", v).strip()
    return v[:limit] if v else None


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v) if math.isfinite(v) else None


def _items(v, lo, hi):
    return v if isinstance(v, list) and lo <= len(v) <= hi else None


def validate_scene(scene):
    """Return a normalized scene dict, or None to fall back to the image plate."""
    if not isinstance(scene, dict):
        return None
    kind = scene.get("type")
    if kind not in SCENE_TYPES:
        return None
    if kind == "image":
        return {"type": "image"}
    if kind == "stat":
        value, label = _text(scene.get("value"), 16), _text(scene.get("label"), 60)
        return {"type": kind, "value": value, "label": label} if value else None
    if kind == "chart":
        raw = _items(scene.get("bars") or scene.get("points"), 2, 6)
        if not raw:
            return None
        bars = []
        for b in raw:
            if not isinstance(b, dict):
                return None
            label, value = _text(b.get("label"), 22), _num(b.get("value"))
            if label is None or value is None or value < 0:
                return None
            bars.append({"label": label, "value": value})
        if max(b["value"] for b in bars) <= 0:
            return None
        return {"type": kind, "title": _text(scene.get("title"), 48),
                "unit": _text(scene.get("unit"), 12), "bars": bars,
                "line": bool(scene.get("points")) and not scene.get("bars")}
    if kind == "timeline":
        raw = _items(scene.get("events"), 2, 5)
        if not raw:
            return None
        events = []
        for e in raw:
            if not isinstance(e, dict):
                return None
            when, label = _text(e.get("when"), 18), _text(e.get("label"), 64)
            if when is None or label is None:
                return None
            events.append({"when": when, "label": label})
        return {"type": kind, "title": _text(scene.get("title"), 48), "events": events}
    if kind == "flow":
        raw = _items(scene.get("steps"), 2, 5)
        if not raw:
            return None
        steps = [_text(s, 42) for s in raw]
        if any(s is None for s in steps):
            return None
        return {"type": kind, "title": _text(scene.get("title"), 48), "steps": steps}
    if kind == "quote":
        text = _text(scene.get("text"), 220)
        if not text:
            return None
        return {"type": kind, "text": text, "attribution": _text(scene.get("attribution"), 48)}
    if kind == "type":
        raw = _items(scene.get("lines"), 1, 4)
        if not raw:
            return None
        lines = [_text(s, 40) for s in raw]
        if any(s is None for s in lines):
            return None
        return {"type": kind, "lines": lines}
    return None


def _ease(t):
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3


def _stagger(p, i, n, span=0.55):
    """Per-item animation progress: items start spread over the first `span`."""
    start = span * i / max(1, n)
    return _ease((p - start) / max(0.05, 1 - span))


def _fmt(v):
    return f"{v:,.0f}" if v == int(v) else f"{v:,.1f}"


class ScenePainter:
    """Draws one validated scene; `font`/`wrap` are render.py's helpers."""

    def __init__(self, font, wrap):
        self.font, self.wrap = font, wrap

    def draw(self, frame, scene: dict, p: float, k: float):
        """p: beat progress 0..1. Animation completes by p≈0.65, then holds."""
        W, H = frame.size
        ap = _ease(min(1.0, p / 0.65))
        x0, x1 = int(W * 0.06), int(W * 0.94)
        y0, y1 = int(H * 0.155), int(H * 0.525)
        panel = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
        d = ImageDraw.Draw(panel)
        d.rounded_rectangle((0, 0, panel.width - 1, panel.height - 1), int(28 * k),
                            fill=PANEL, outline=ACCENT + (int(160 * ap),), width=max(2, int(2 * k)))
        kind = scene["type"]
        getattr(self, f"_{kind}")(d, scene, ap, k, panel.width, panel.height)
        frame.alpha_composite(panel, (x0, y0))

    def _title(self, d, scene, ap, k, w, y=int(26)):
        if scene.get("title"):
            f = self.font(int(30 * k), "Bold")
            t = scene["title"].upper()
            d.text(((w - f.getlength(t)) / 2, y * k), t, font=f,
                   fill=ACCENT + (int(255 * ap),))
            return y + 52
        return y + 6

    def _stat(self, d, scene, ap, k, w, h):
        value = scene["value"]
        m = re.match(r"^([^\d]*)([\d,]*\.?\d+)(.*)$", value)
        shown = value
        if m and ap < 1:
            num = float(m.group(2).replace(",", ""))
            dec = len(m.group(2).split(".")[1]) if "." in m.group(2) else 0
            shown = f"{m.group(1)}{num * ap:,.{dec}f}{m.group(3)}"
        size = int(150 * k)
        f = self.font(size, "ExtraBold")
        while f.getlength(shown) > w * 0.88 and size > int(48 * k):
            size -= int(8 * k)
            f = self.font(size, "ExtraBold")
        y = h * 0.30
        d.text(((w - f.getlength(shown)) / 2, y), shown, font=f, fill=ACCENT + (int(255 * ap),))
        if scene.get("label"):
            lf = self.font(int(34 * k), "Bold")
            lines = self.wrap(scene["label"].upper(), lf, w * 0.84)
            for i, ln in enumerate(lines[:2]):
                d.text(((w - lf.getlength(ln)) / 2, y + size + int(26 * k) + i * int(42 * k)),
                       ln, font=lf, fill=WHITE + (int(255 * ap),))

    def _chart(self, d, scene, ap, k, w, h):
        top = self._title(d, scene, ap, k, w) * k
        bars, unit = scene["bars"], scene.get("unit") or ""
        vmax = max(b["value"] for b in bars)
        lf, vf = self.font(int(25 * k), "SemiBold", ui=True), self.font(int(27 * k), "Bold")
        left, right = int(w * 0.30), int(w * 0.86)
        area_h = h - top - int(30 * k)
        row = area_h / len(bars)
        for i, b in enumerate(bars):
            q = _stagger(ap, i, len(bars))
            cy = top + row * (i + 0.5)
            bh = min(row * 0.52, int(44 * k))
            label = b["label"]
            while lf.getlength(label) > left - int(24 * k) and len(label) > 4:
                label = label[:-2]
            d.text((left - int(14 * k) - lf.getlength(label), cy - int(15 * k)), label,
                   font=lf, fill=WHITE + (int(255 * q),))
            bw = (right - left) * (b["value"] / vmax) * q
            if bw > 2:
                d.rounded_rectangle((left, cy - bh / 2, left + bw, cy + bh / 2),
                                    int(bh / 2), fill=BAR_COLORS[i % len(BAR_COLORS)] + (255,))
            val = f"{_fmt(b['value'])}{unit}"
            d.text((left + bw + int(10 * k), cy - int(16 * k)), val, font=vf,
                   fill=WHITE + (int(255 * q),))

    def _timeline(self, d, scene, ap, k, w, h):
        top = self._title(d, scene, ap, k, w) * k
        events = scene["events"]
        x = int(w * 0.16)
        y_start, y_end = top + int(24 * k), h - int(36 * k)
        step = (y_end - y_start) / max(1, len(events) - 1) if len(events) > 1 else 0
        d.line((x, y_start, x, y_start + (y_end - y_start) * ap),
               fill=ACCENT + (220,), width=max(3, int(4 * k)))
        wf, lf = self.font(int(28 * k), "ExtraBold"), self.font(int(27 * k), "SemiBold", ui=True)
        for i, e in enumerate(events):
            q = _stagger(ap, i, len(events))
            if q <= 0:
                continue
            cy = y_start + step * i
            r = int(11 * k * q)
            d.ellipse((x - r, cy - r, x + r, cy + r), fill=ACCENT + (255,))
            tx = x + int(34 * k) + int(24 * k * (1 - q))
            d.text((tx, cy - int(34 * k)), e["when"], font=wf, fill=ACCENT + (int(255 * q),))
            lines = self.wrap(e["label"], lf, w - tx - int(28 * k))
            for j, ln in enumerate(lines[:2]):
                d.text((tx, cy + int(2 * k) + j * int(33 * k)), ln, font=lf,
                       fill=WHITE + (int(255 * q),))

    def _flow(self, d, scene, ap, k, w, h):
        top = self._title(d, scene, ap, k, w) * k
        steps = scene["steps"]
        area_h = h - top - int(28 * k)
        row = area_h / len(steps)
        bw, bh = int(w * 0.78), min(row * 0.62, int(86 * k))
        f = self.font(int(30 * k), "Bold")
        for i, s in enumerate(steps):
            q = _stagger(ap, i, len(steps))
            if q <= 0:
                continue
            cy = top + row * (i + 0.5)
            x0 = (w - bw) / 2 + int(40 * k * (1 - q))
            d.rounded_rectangle((x0, cy - bh / 2, x0 + bw, cy + bh / 2), int(18 * k),
                                fill=(18, 103, 115, int(235 * q)),
                                outline=ACCENT + (int(200 * q),), width=max(2, int(2 * k)))
            lines = self.wrap(s, f, bw * 0.9)
            ly = cy - len(lines[:2]) * int(19 * k)
            for ln in lines[:2]:
                d.text(((w - f.getlength(ln)) / 2 + int(40 * k * (1 - q)), ly), ln,
                       font=f, fill=WHITE + (int(255 * q),))
                ly += int(38 * k)
            if i < len(steps) - 1:
                ay = cy + bh / 2 + int(4 * k)
                d.polygon([(w / 2 - int(12 * k), ay), (w / 2 + int(12 * k), ay),
                           (w / 2, ay + int(16 * k))], fill=ACCENT + (int(255 * q),))

    def _quote(self, d, scene, ap, k, w, h):
        f = self.font(int(96 * k), "ExtraBold")
        d.text((int(36 * k), int(18 * k)), "“", font=f, fill=ACCENT + (int(255 * ap),))
        qf = self.font(int(40 * k), "Bold")
        lines = self.wrap(scene["text"], qf, w * 0.82)
        y = h * 0.26 + int(30 * k * (1 - ap))
        for ln in lines[:5]:
            d.text(((w - qf.getlength(ln)) / 2, y), ln, font=qf,
                   fill=WHITE + (int(255 * ap),))
            y += int(50 * k)
        if scene.get("attribution"):
            af = self.font(int(28 * k), "SemiBold", ui=True)
            t = f"— {scene['attribution']}"
            d.text(((w - af.getlength(t)) / 2, y + int(18 * k)), t, font=af,
                   fill=MUTED + (int(255 * ap),))

    def _type(self, d, scene, ap, k, w, h):
        lines = scene["lines"]
        size = int(64 * k) if len(lines) <= 2 else int(52 * k)
        f = self.font(size, "ExtraBold")
        lh = int(size * 1.22)
        y = (h - lh * len(lines)) / 2
        for i, ln in enumerate(lines):
            q = _stagger(ap, i, len(lines))
            if q <= 0:
                continue
            text = ln.upper()
            while f.getlength(text) > w * 0.88 and len(text) > 4:
                text = text[:-2]
            x = (w - f.getlength(text)) / 2 - int(60 * k * (1 - q))
            d.text((x, y + i * lh), text, font=f,
                   fill=(ACCENT if i == 0 else WHITE) + (int(255 * q),))
