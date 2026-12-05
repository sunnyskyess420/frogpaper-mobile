"""Text overlay rendering for the mobile app's "Add text" feature.

Ported down from the desktop's ``style_transfer.add_text_overlay`` but kept
deliberately small: the phone needs a legible caption on a wallpaper, not the
desktop's full font/position/drag editor. Rendering lives here (Python +
Pillow) rather than in React Native so the APK stays small and both gallery
sources get identical output.

The public entry point is :func:`render_text_overlay`, which takes raw image
bytes plus a few parameters and returns the rendered bytes. It never touches
the filesystem - the route decides where the source bytes come from.
"""

import io
import logging
from pathlib import Path

log = logging.getLogger("frogpaper")

# Position presets offered by the app. ``bottom-right`` is the default: a
# small caption in the corner reads as a watermark instead of covering the
# picture. ``center`` exists for the rare deliberate caption.
POSITIONS = (
    "top-left",
    "top-center",
    "top-right",
    "bottom-left",
    "bottom-center",
    "bottom-right",
    "center",
)
DEFAULT_POSITION = "bottom-right"

# Text direction. Horizontal is the default; the vertical options render the
# caption on a layer, rotate it, and composite - handy for spine-style
# captions on the side of a wallpaper.
ORIENTATIONS = ("horizontal", "vertical-up", "vertical-down")
DEFAULT_ORIENTATION = "horizontal"

# Caption colours offered by the app, as hex. The backend accepts any CSS
# colour name or #rrggbb via ImageColor, but the sheet only sends these.
OVERLAY_COLORS = ("#ffffff", "#111111", "#ffd54a", "#4dd0e1", "#f48fb1", "#81c784")
DEFAULT_COLOR = "#ffffff"

MAX_TEXT_LENGTH = 120
# Generous bounds: the app sends a pixel size, a hostile client could ask for
# anything - clamp rather than trust.
MIN_FONT_SIZE = 10
MAX_FONT_SIZE = 160

# Font families offered by the app, as ids the client sends. The TTFs are
# bundled in backend/fonts (all SIL Open Font License, from Google Fonts);
# "default" keeps Pillow's embedded font so the feature still works if a
# file goes missing. Unknown ids fall back to default rather than failing.
FONT_DIR = Path(__file__).resolve().parent.parent / "fonts"
FONT_FAMILIES = {
    "default": None,
    "anton": "Anton-Regular.ttf",
    "bebas": "BebasNeue-Regular.ttf",
    "pacifico": "Pacifico-Regular.ttf",
    "russo": "RussoOne-Regular.ttf",
}
DEFAULT_FONT = "default"

_PADDING_RATIO = 0.025  # edge padding as a fraction of the smaller side
_MIN_PADDING = 12


def _font(size, family=DEFAULT_FONT):
    """Best available Pillow font at ``size`` pixels.

    A bundled family TTF wins when ``family`` names one; otherwise
    ``load_default(size=...)`` ships an embedded font that scales, so this
    works on the slim Render image where no system fonts exist. Older Pillow
    versions lack the size argument - fall back to the plain default and to
    any DejaVu font we can find before giving up entirely.
    """
    from PIL import ImageFont

    filename = FONT_FAMILIES.get(family)
    if filename:
        try:
            return ImageFont.truetype(str(FONT_DIR / filename), size)
        except Exception:  # noqa: BLE001 - missing/corrupt font -> default
            pass
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        pass
    except Exception:  # noqa: BLE001 - keep looking
        pass
    for name in ("DejaVuSans.ttf", "arial.ttf", "LiberationSans-Regular.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:  # noqa: BLE001
            continue
    try:
        return ImageFont.load_default()
    except Exception:  # noqa: BLE001
        return None


def _fit_font_size(draw, text, img_width, base_size, family=DEFAULT_FONT):
    """Shrink the font until the text fits inside the image width.

    Long captions (the default "Made With FrogPaper" is short, but the field
    is free text) must wrap the edge of the picture, not run off it.
    """
    font = _font(base_size, family)
    if font is None:
        return None, base_size
    max_width = max(1, img_width - 2 * int(img_width * _PADDING_RATIO))
    size = base_size
    while size > MIN_FONT_SIZE:
        box = draw.textbbox((0, 0), text, font=_font(size, family))
        if (box[2] - box[0]) <= max_width:
            return _font(size, family), size
        size = max(MIN_FONT_SIZE, int(size * 0.85))
    return _font(MIN_FONT_SIZE, family), MIN_FONT_SIZE


def _color_rgb(value):
    """CSS colour name or #rrggbb -> (r, g, b); white on anything unreadable."""
    from PIL import ImageColor

    try:
        rgb = ImageColor.getrgb(str(value or "").strip())
        if len(rgb) >= 3:
            return tuple(int(c) for c in rgb[:3])
    except Exception:  # noqa: BLE001
        pass
    return (255, 255, 255)


def _luminance(rgb):
    """Rough perceived brightness 0-255, for picking a readable outline."""
    r, g, b = rgb
    return int(0.299 * r + 0.587 * g + 0.114 * b)


def _fraction(value, label):
    """Parse a 0..1 placement fraction; None stays None, junk raises."""
    if value in (None, ""):
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} must be a number between 0 and 1.")
    return max(0.0, min(1.0, f))


def render_text_overlay(image_bytes, text, position=DEFAULT_POSITION, font_size=None, color=None, font=None, x=None, y=None, orientation=None):
    """Draw ``text`` onto ``image_bytes`` and return the result.

    Returns ``(data: bytes, mime_type: str, width: int, height: int)``.
    JPEG is used for opaque sources (much smaller for photos); PNG only when
    the source has an alpha channel worth keeping.

    Raises ``ValueError`` for unusable input - callers map that to a 400.
    """
    from PIL import Image, ImageDraw

    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        raise ValueError("Text is empty.")
    if len(cleaned) > MAX_TEXT_LENGTH:
        raise ValueError(f"Text must be {MAX_TEXT_LENGTH} characters or fewer.")
    if position not in POSITIONS:
        raise ValueError(f"Unknown position '{position}'.")
    fill_rgb = _color_rgb(color) if color else (255, 255, 255)
    family = font if font in FONT_FAMILIES else DEFAULT_FONT
    # Tap-to-place: x/y are 0..1 fractions of the image and win over the
    # position presets when both arrive. The text's centre lands on the
    # point, then clamps inside the frame like every preset does.
    place_x = _fraction(x, "x")
    place_y = _fraction(y, "y")
    orient = orientation if orientation in ORIENTATIONS else DEFAULT_ORIENTATION

    try:
        img = Image.open(io.BytesIO(image_bytes))
        img.load()
    except Exception as exc:  # noqa: BLE001 - Pillow raises many types
        raise ValueError("That file is not a readable image.") from exc

    had_alpha = img.mode in ("RGBA", "LA") or (
        img.mode == "P" and "transparency" in img.info
    )
    if img.mode != "RGBA":
        img = img.convert("RGBA")

    width, height = img.size
    draw = ImageDraw.Draw(img)

    # Default size scales with the image so the same caption looks right on a
    # thumbnail and on a 1440p wallpaper; an explicit font_size overrides it.
    if font_size is None:
        base_size = int(round(min(width, height) * 0.028))
        base_size = max(18, min(48, base_size))
    else:
        try:
            base_size = int(font_size)
        except (TypeError, ValueError):
            raise ValueError("font_size must be a number.")
        base_size = max(MIN_FONT_SIZE, min(MAX_FONT_SIZE, base_size))

    # Vertical captions are constrained by the image's HEIGHT (they run down
    # the frame), horizontal ones by its width.
    constraint = height if orient != "horizontal" else width
    font_obj, used_size = _fit_font_size(draw, cleaned, constraint, base_size, family)
    if font_obj is None:
        raise ValueError("No usable font is available on this server.")

    bbox = draw.textbbox((0, 0), cleaned, font=font_obj)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    pad = max(_MIN_PADDING, int(min(width, height) * _PADDING_RATIO))

    # Fill in the chosen colour with an outline in the opposite brightness:
    # readable on light and dark wallpapers alike, which is the whole point
    # of a caption. stroke_width scales gently with the font.
    outline_rgb = (255, 255, 255) if _luminance(fill_rgb) < 140 else (0, 0, 0)
    outline = max(1, used_size // 14)
    fill = fill_rgb + (255,)
    stroke_fill = outline_rgb + (220,)

    layer = None
    if orient != "horizontal":
        # Draw the caption on its own transparent layer with margin for the
        # outline, rotate it, and treat the rotated box as the text size for
        # placement. vertical-up reads bottom-to-top, vertical-down top-to-bottom.
        margin = outline * 2 + 4
        layer = Image.new("RGBA", (text_w + 2 * margin, text_h + 2 * margin), (0, 0, 0, 0))
        ldraw = ImageDraw.Draw(layer)
        ldraw.text((margin, margin), cleaned, font=font_obj, fill=fill, stroke_width=outline, stroke_fill=stroke_fill)
        layer = layer.rotate(90 if orient == "vertical-up" else -90, expand=True, resample=Image.BICUBIC)
        text_w, text_h = layer.size

    if place_x is not None and place_y is not None:
        x = place_x * width - text_w / 2
        y = place_y * height - text_h / 2
    elif position == "top-left":
        x, y = pad, pad
    elif position == "top-center":
        x, y = (width - text_w) // 2, pad
    elif position == "top-right":
        x, y = width - text_w - pad, pad
    elif position == "bottom-left":
        x, y = pad, height - text_h - pad
    elif position == "bottom-center":
        x, y = (width - text_w) // 2, height - text_h - pad
    elif position == "center":
        x, y = (width - text_w) // 2, (height - text_h) // 2
    else:  # bottom-right (default)
        x, y = width - text_w - pad, height - text_h - pad
    x = max(0, min(x, max(0, width - text_w)))
    y = max(0, min(y, max(0, height - text_h)))

    if layer is not None:
        img.alpha_composite(layer, (int(round(x)), int(round(y))))
    else:
        draw.text(
            (x, y),
            cleaned,
            font=font_obj,
            fill=fill,
            stroke_width=outline,
            stroke_fill=stroke_fill,
        )

    out = io.BytesIO()
    if had_alpha:
        img.save(out, format="PNG")
        return out.getvalue(), "image/png", width, height
    rgb = img.convert("RGB")
    rgb.save(out, format="JPEG", quality=92)
    return out.getvalue(), "image/jpeg", width, height
