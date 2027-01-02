"""Scene validation + painting smoke tests (in-memory only, no video render)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from scenes import ScenePainter, validate_scene  # noqa: E402
try:
    from PIL import Image, ImageFont
except ImportError:
    Image = ImageFont = None


def _font(size, weight="ExtraBold", ui=False):
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                 "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        try:
            return ImageFont.truetype(path, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _wrap(text, f, maxw):
    lines, cur = [], ""
    for w in text.split():
        trial = f"{cur} {w}".strip()
        if f.getlength(trial) <= maxw or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


VALID = [
    {"type": "image"},
    {"type": "stat", "value": "512 bytes", "label": "KV cache per token"},
    {"type": "chart", "title": "KV cache at 1M tokens", "unit": " GiB",
     "bars": [{"label": "Elephant-1", "value": 0.5}, {"label": "Llama-3.2-1B", "value": 32}]},
    {"type": "chart", "points": [{"label": "4k", "value": 89.7}, {"label": "1M", "value": 88.1}]},
    {"type": "timeline", "events": [{"when": "1910", "label": "Volume one"},
                                     {"when": "1912", "label": "1 + 1 = 2 promised"}]},
    {"type": "flow", "steps": ["Write one KV head", "Share it", "Read it back"]},
    {"type": "quote", "text": "A tiny model with a million-token memory.", "attribution": "README"},
    {"type": "type", "lines": ["One head.", "Every layer."]},
]

INVALID = [
    None, "chart", 42, {}, {"type": "pie"},
    {"type": "stat"}, {"type": "stat", "value": ""},
    {"type": "chart", "bars": [{"label": "a", "value": 1}]},
    {"type": "chart", "bars": [{"label": "a", "value": -1}, {"label": "b", "value": 2}]},
    {"type": "chart", "bars": [{"label": "a", "value": "x"}, {"label": "b", "value": 2}]},
    {"type": "chart", "bars": [{"label": "a", "value": 0}, {"label": "b", "value": 0}]},
    {"type": "timeline", "events": [{"when": "1910"}]},
    {"type": "flow", "steps": ["only one"]},
    {"type": "flow", "steps": ["a"] * 9},
    {"type": "quote", "text": "  "},
    {"type": "type", "lines": []},
]


class ValidateSceneTest(unittest.TestCase):
    def test_valid_scenes_normalize(self):
        for scene in VALID:
            self.assertIsNotNone(validate_scene(scene), scene)

    def test_malformed_scenes_fall_back(self):
        for scene in INVALID:
            self.assertIsNone(validate_scene(scene), scene)

    def test_long_strings_truncate(self):
        scene = validate_scene({"type": "quote", "text": "x " * 300})
        self.assertLessEqual(len(scene["text"]), 220)


@unittest.skipIf(Image is None, 'Pillow not installed')
class PaintSceneTest(unittest.TestCase):
    def test_every_scene_type_paints_without_crashing(self):
        painter = ScenePainter(_font, _wrap)
        for raw in VALID:
            scene = validate_scene(raw)
            if scene["type"] == "image":
                continue
            for p in (0.0, 0.3, 0.65, 1.0):
                frame = Image.new("RGBA", (720, 1280), (10, 20, 30, 255))
                painter.draw(frame, scene, p, 1.0)
                self.assertEqual(frame.size, (720, 1280))


if __name__ == "__main__":
    unittest.main()
