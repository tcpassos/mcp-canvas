"""What the page sends back, turned into images.

The page sends what the user drew rather than a picture of it, so the message stays
short enough for a chat program to show when it asks the user to confirm it. It is a
list of marks joined by `;`, in the order they were drawn, in canvas pixels:

- a stroke, `size:x,y x,y ...`, `size` being the brush width, with an `e` after the
  size for an eraser stroke;
- an area, `a:x,y x,y x,y`: a filled outline (a rectangle, an ellipse, a lasso, what
  the bucket filled). Rings are separated by `|`, and where they overlap an odd number
  of times is inside. `ae:` takes paint away;
- `i`, which turns what is painted so far into what is not.

A canvas opened with `regions` sends one line per region, `name=marks`.
"""
from __future__ import annotations

import io
import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter

#: Longest side of the picture the page paints over, by default.
CANVAS_MAX_SIDE = 1024
#: Longest text accepted. A scribble is a few hundred characters.
STROKES_MAX_CHARS = 60_000
#: How far outside the canvas the corner of an area may be.
_SLACK = 16

_POINTS = r"-?\d{1,5},-?\d{1,5}(?: -?\d{1,5},-?\d{1,5})*"
_STROKE = re.compile(rf"^(\d{{1,4}})(e?):({_POINTS})$")
_AREA = re.compile(rf"^a(e?):({_POINTS}(?:\|{_POINTS})*)$")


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


def draw_regions(strokes: str, size: tuple[int, int], *,
                 canvas: tuple[int, int] | None = None) -> list[tuple[str, Image.Image]]:
    """What the page sent, as one black and white image of `size` per region that has
    something painted: white is painted. A canvas without regions gives one image with
    an empty name.

    `canvas` is the size the page painted at (the `width` and `height` of its config).
    Leave it out when that was `canvas_size(size)`.
    """
    text = (strokes or "").strip()
    if not text:
        raise StrokeError("nothing is painted")
    if len(text) > STROKES_MAX_CHARS:
        raise StrokeError("too much is drawn")
    canvas = canvas or canvas_size(size)
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    if any("=" in line for line in lines):
        if not all("=" in line for line in lines):
            raise StrokeError("a region is not in the form name=marks")
        layers = [(name.strip(), marks) for name, marks in (line.split("=", 1) for line in lines)]
    else:
        layers = [("", ";".join(lines))]
    regions = [(name, _raster(marks, size, canvas)) for name, marks in layers]
    regions = [(name, mask) for name, mask in regions if mask.getbbox() is not None]
    if not regions:
        raise StrokeError("nothing is painted")
    return regions


def draw_mask(strokes: str, size: tuple[int, int], *,
              canvas: tuple[int, int] | None = None) -> Image.Image:
    """What the page sent as one black and white image of `size`: white is painted, in
    any region. `canvas` as for `draw_regions`."""
    masks = [mask for _, mask in draw_regions(strokes, size, canvas=canvas)]
    merged = masks[0]
    for mask in masks[1:]:
        merged = ImageChops.lighter(merged, mask)
    return merged


def _raster(marks: str, size: tuple[int, int], canvas: tuple[int, int]) -> Image.Image:
    scale = size[0] / canvas[0]
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)

    def points(text: str, slack: int) -> list[tuple[float, float]]:
        found = []
        for pair in text.split():
            x, y = (int(v) for v in pair.split(","))
            if not (-slack <= x <= canvas[0] + slack and -slack <= y <= canvas[1] + slack):
                raise StrokeError("a mark leaves the canvas")
            found.append((x * scale, y * scale))
        return found

    for mark in marks.split(";"):
        mark = mark.strip()
        if mark == "i":
            mask = ImageChops.invert(mask)
            draw = ImageDraw.Draw(mask)
            continue
        area = _AREA.match(mark)
        if area:
            rings = [points(ring, _SLACK) for ring in area.group(2).split("|")]
            if any(len(ring) < 3 for ring in rings):
                raise StrokeError("an area needs three points or more")
            # Inside is where the rings overlap an odd number of times: each ring
            # filled on its own, then the difference of them all.
            inside = Image.new("L", size, 0)
            for ring in rings:
                one = Image.new("L", size, 0)
                ImageDraw.Draw(one).polygon(ring, fill=255)
                inside = ImageChops.difference(inside, one)
            edge = ImageDraw.Draw(inside)
            for ring in rings:              # the outline, so the patch meets the paint around it
                edge.line(ring + ring[:1], fill=255, width=2)
            mask.paste(0 if area.group(1) else 255, mask=inside)
            continue
        match = _STROKE.match(mark)
        if not match:
            raise StrokeError("a mark is not in the form size:x,y x,y, a:x,y x,y x,y or i")
        brush = int(match.group(1))
        if not 1 <= brush <= max(canvas):
            raise StrokeError("brush size out of range")
        fill = 0 if match.group(2) else 255
        line = points(match.group(3), brush)
        width = max(1, round(brush * scale))
        radius = width / 2
        if len(line) > 1:
            draw.line(line, fill=fill, width=width, joint="curve")
        for x, y in (line[0], line[-1]):          # round ends, and single taps
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)
    return mask


def draw_sketch(strokes: str, size: tuple[int, int], *,
                canvas: tuple[int, int] | None = None) -> Image.Image:
    """What the page sent as a drawing of `size`: dark lines on white."""
    return Image.eval(draw_mask(strokes, size, canvas=canvas), lambda v: 255 - v).convert("RGB")


def feather(mask: Image.Image, grow: float, blur: float) -> Image.Image:
    """The mask grown by `grow` pixels and its edge blurred by `blur`, so what is done
    inside it fades into the picture instead of ending on a line."""
    grown = mask.filter(ImageFilter.MaxFilter(round(grow) * 2 + 1)) if round(grow) else mask
    return grown.filter(ImageFilter.GaussianBlur(blur)) if blur > 0 else grown
