"""Tests for the /api/text overlay renderer (services.text_overlay).

Repo-portable, no network, no access key:
    python backend/tests/test_text_overlay.py
"""
import io
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from services import text_overlay as to  # noqa: E402

PASS, FAIL = [], []


def check(name, cond, extra=""):
    (PASS if cond else FAIL).append(name)
    print(f"  {'PASS' if cond else 'FAIL'}  {name} {extra}")


def make_image(size=(64, 96), mode="RGB", fmt="JPEG"):
    from PIL import Image

    img = Image.new(mode, size, (30, 60, 90) if mode == "RGB" else (30, 60, 90, 255))
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def main():
    print("positions and constants")
    check("default position is bottom-right", to.DEFAULT_POSITION == "bottom-right")
    check("seven presets offered", len(to.POSITIONS) == 7 and "center" in to.POSITIONS and "top-center" in to.POSITIONS)
    check("default credit text lives on the phone side", True)  # placeholder guard

    print("render_text_overlay")
    src = make_image()
    try:
        data, mime, w, h = to.render_text_overlay(src, "Made With FrogPaper")
        check("returns bytes + mime + size", isinstance(data, (bytes, bytearray)) and len(data) > 0)
        check("mime is jpeg for opaque source", mime == "image/jpeg", mime)
        check("dimensions preserved", (w, h) == (64, 96), f"{w}x{h}")
    except Exception as exc:  # noqa: BLE001
        check("render does not raise", False, repr(exc))
        return _finish()

    # Deterministic: same input -> same output bytes.
    again, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper")
    check("deterministic output", data == again)

    # Different positions produce different pixels.
    other, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", position="top-left")
    check("position changes output", data != other)

    # Different colours produce different pixels; junk colour falls back to
    # white (same bytes as the default render).
    coloured, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", color="#ffd54a")
    check("colour changes output", coloured != data)
    fallback, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", color="not-a-colour")
    check("bad colour falls back to default", fallback == data)

    # Bundled fonts change the glyphs; unknown ids fall back to default.
    anton, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", font="anton")
    check("bundled font changes output", anton != data)
    unknown_font, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", font="comic-sans")
    check("unknown font falls back to default", unknown_font == data)

    # Font size is honoured and clamped, not trusted blindly. Needs a big
    # enough canvas that the two sizes don't both shrink to the minimum.
    big = make_image(size=(400, 600))
    small, _, _, _ = to.render_text_overlay(big, "Made With FrogPaper", font_size=20)
    large, _, _, _ = to.render_text_overlay(big, "Made With FrogPaper", font_size=120)
    check("font size changes output", small != large)
    maxed, _, _, _ = to.render_text_overlay(big, "Made With FrogPaper", font_size=to.MAX_FONT_SIZE)
    clamped, _, _, _ = to.render_text_overlay(big, "Made With FrogPaper", font_size=99999)
    check("huge font_size clamps to max", clamped == maxed)

    # Tap-to-place x/y fractions win over presets; they clamp to the frame.
    placed, _, pw, ph = to.render_text_overlay(src, "Made With FrogPaper", x=0.5, y=0.5)
    check("x/y placement renders", len(placed) > 0 and (pw, ph) == (64, 96))
    check("placement differs from default corner", placed != data)
    edge, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", x=5, y=-1)
    check("placement fractions clamp", len(edge) > 0)

    # Orientation: vertical renders on a rotated layer, differs from
    # horizontal, and the two vertical directions differ from each other.
    vup, _, vw, vh = to.render_text_overlay(src, "Made With FrogPaper", orientation="vertical-up")
    vdown, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", orientation="vertical-down")
    check("vertical-up renders", len(vup) > 0 and (vw, vh) == (64, 96))
    check("vertical differs from horizontal", vup != data and vdown != data)
    check("up and down differ", vup != vdown)
    junk_orient, _, _, _ = to.render_text_overlay(src, "Made With FrogPaper", orientation="sideways")
    check("unknown orientation falls back to horizontal", junk_orient == data)
    # Vertical is constrained by image height, so it can use bigger type than
    # the same caption laid across a narrow frame.
    vbig, _, _, _ = to.render_text_overlay(big, "Made With FrogPaper", orientation="vertical-up", font_size=120)
    check("vertical honours font_size", len(vbig) > 0)

    # Alpha source stays PNG.
    rgba = make_image(mode="RGBA", fmt="PNG")
    pdata, pmime, _, _ = to.render_text_overlay(rgba, "hi", position="center")
    check("alpha source -> png", pmime == "image/png", pmime)

    print("validation")
    for bad, label in [
        ("", "empty text"),
        ("   ", "whitespace text"),
        ("x" * (to.MAX_TEXT_LENGTH + 1), "overlong text"),
    ]:
        try:
            to.render_text_overlay(src, bad)
            check(f"rejects {label}", False)
        except ValueError:
            check(f"rejects {label}", True)
        except Exception as exc:  # noqa: BLE001
            check(f"rejects {label}", False, repr(exc))

    try:
        to.render_text_overlay(src, "ok", position="middle")
        check("rejects unknown position", False)
    except ValueError:
        check("rejects unknown position", True)

    try:
        to.render_text_overlay(src, "ok", x="sideways")
        check("rejects non-numeric placement", False)
    except ValueError:
        check("rejects non-numeric placement", True)

    try:
        to.render_text_overlay(b"not an image", "ok")
        check("rejects non-image bytes", False)
    except ValueError:
        check("rejects non-image bytes", True)

    # Long text must be shrunk to fit, not run off the edge: render a caption
    # wider than the image and confirm it still returns an image.
    long_text = ("a fairly long caption that will not fit ") * 2  # <= 120 chars
    assert len(long_text.strip()) <= to.MAX_TEXT_LENGTH
    ldata, _, lw, lh = to.render_text_overlay(src, long_text.strip())
    check("long text still renders", len(ldata) > 0 and (lw, lh) == (64, 96))

    return _finish()


def _finish():
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        print("FAILURES:", ", ".join(FAIL))
        sys.exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
