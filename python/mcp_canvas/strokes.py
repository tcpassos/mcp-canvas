"""The strokes the page sends back, turned into images.

The page sends what the user drew rather than a picture of it, so the message stays
short enough for a chat program to show when it asks the user to confirm it. One
stroke is `size:x,y x,y ...` in canvas pixels, `size` being the brush width; an `e`
after the size makes it an eraser stroke. Strokes are joined by `;`, in the order they
were drawn.
"""
from __future__ import annotations

import io
import re

from PIL import Image, ImageDraw, ImageFilter

#: Longest side of the picture the page paints over, by default.
CANVAS_MAX_SIDE = 1024
#: Longest stroke text accepted. A scribble is a few hundred characters.
STROKES_MAX_CHARS = 20_000

_STROKE = re.compile(r"^(\d{1,4})(e?):((?:-?\d{1,5},-?\d{1,5})(?: -?\d{1,5},-?\d{1,5})*)$")


class StrokeError(ValueError):
    """The strokes the page sent cannot be used."""


def canvas_size(image_size: tuple[int, int], max_side: int = CANVAS_MAX_SIDE) -> tuple[int, int]:
    """The size the page paints at for an image of `image_size`: the image itself, or
    shrunk to `max_side` on its longest side."""
    probe = Image.new("1", image_size)
    probe.thumbnail((max_side, max_side))
    return probe.size


def shrink_for_canvas(image: Image.Image, max_side: int = CANVAS_MAX_SIDE) -> tuple[bytes, int, int]:
    """The image as a JPEG for the page, with the size it was shrunk to."""
    small = image.convert("RGB")
    small.thumbnail((max_side, max_side))
    buffer = io.BytesIO()
    small.save(buffer, format="JPEG", quality=85)
    return buffer.getvalue(), small.width, small.height


def draw_mask(strokes: str, size: tuple[int, int], *,
              canvas: tuple[int, int] | None = None) -> Image.Image:
    """The strokes as a black and white image of `size`: white is painted.

    `canvas` is the size the page painted at (the `width` and `height` of its config).
    Leave it out when that was `canvas_size(size)`.
    """
    text = (strokes or "").strip()
    if not text:
        raise StrokeError("nothing is painted")
    if len(text) > STROKES_MAX_CHARS:
        raise StrokeError("too many strokes")
    canvas = canvas or canvas_size(size)
    scale = size[0] / canvas[0]
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)
    for stroke in text.split(";"):
        match = _STROKE.match(stroke.strip())
        if not match:
            raise StrokeError("a stroke is not in the form size:x,y x,y")
        brush = int(match.group(1))
        if not 1 <= brush <= max(canvas):
            raise StrokeError("brush size out of range")
        fill = 0 if match.group(2) else 255
        points = []
        for pair in match.group(3).split():
            x, y = (int(v) for v in pair.split(","))
            if not (-brush <= x <= canvas[0] + brush and -brush <= y <= canvas[1] + brush):
                raise StrokeError("a stroke leaves the canvas")
            points.append((x * scale, y * scale))
        width = max(1, round(brush * scale))
        radius = width / 2
        if len(points) > 1:
            draw.line(points, fill=fill, width=width, joint="curve")
        for x, y in (points[0], points[-1]):          # round ends, and single taps
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)
    if mask.getbbox() is None:
        raise StrokeError("nothing is painted")
    return mask


def draw_sketch(strokes: str, size: tuple[int, int], *,
                canvas: tuple[int, int] | None = None) -> Image.Image:
    """The strokes as a drawing of `size`: dark lines on white."""
    return Image.eval(draw_mask(strokes, size, canvas=canvas), lambda v: 255 - v).convert("RGB")


def feather(mask: Image.Image, grow: float, blur: float) -> Image.Image:
    """The mask grown by `grow` pixels and its edge blurred by `blur`, so what is done
    inside it fades into the picture instead of ending on a line."""
    grown = mask.filter(ImageFilter.MaxFilter(round(grow) * 2 + 1)) if round(grow) else mask
    return grown.filter(ImageFilter.GaussianBlur(blur)) if blur > 0 else grown
