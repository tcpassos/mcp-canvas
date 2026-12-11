"""What the server tells the page: see `schema/config.schema.json`."""
from __future__ import annotations

import base64
import json
from typing import Any, Literal
from urllib.parse import urlsplit

#: The key the config travels under, in `_meta` and in the tool's JSON text.
CONFIG_KEY = "mcp-canvas"
#: The tools a config can pick among.
TOOLS = ("brush", "eraser", "rect", "ellipse", "lasso", "fill", "move")
#: Most regions a canvas can have.
REGIONS_MAX = 6


def canvas_config(
    mode: Literal["mask", "sketch", "picture"],
    width: int | None = None,
    height: int | None = None,
    *,
    save_tool: str,
    save_arguments: dict[str, Any] | None = None,
    max_width: int | None = None,
    max_height: int | None = None,
    picture_argument: str = "picture",
    save_url: str | None = None,
    image: bytes | None = None,
    image_mime: str = "image/jpeg",
    image_tool: str | None = None,
    image_arguments: dict[str, Any] | None = None,
    strokes_argument: str = "strokes",
    strokes_resource: str | None = None,
    hint: str | None = None,
    saved: str | None = None,
    tools: list[str] | None = None,
    brush: dict[str, int] | None = None,
    regions: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """A config for the page.

    `mode` is `mask` (paint over a picture) or `sketch` (draw on a blank sheet);
    `width` and `height` are the canvas in pixels, and the strokes come back in those
    pixels. On Done the page calls `save_tool` with `save_arguments` plus the strokes
    as text under `strokes_argument`.

    `strokes_resource` is the URI of a resource of yours whose text is what was last
    saved for this sheet (empty when nothing was). The page reads it as it opens, so
    the drawing is there again when the chat program shows the page anew. After the
    user clears a sheet that was saved, the save tool is called with empty strokes.

    A mask needs its picture: pass `image` (the bytes; they travel in `_meta`, which a
    chat program does not show the language model), `image_tool` (a tool the page
    calls to get it, for chat programs that drop `_meta`), or both. On a sketch the
    picture is optional and is shown faintly under the sheet, to trace over.

    `tools` picks the tools offered and the order of their buttons, among `TOOLS`
    (default: every tool that suits the mode). `brush` sets the brush width in canvas
    pixels, `{"size": ..., "min": ..., "max": ...}` (default: sized against the canvas).

    `regions` lets the user paint several named regions (a mask only): `{}` to let
    them add regions, `{"names": [...]}` to open with these, `"max"` for how many
    there can be. The save tool then gets one line per region; read it with
    `draw_regions`.

    With the mode `picture` the user does not draw: they give a picture of their own
    (a file, a paste, a drop), for a server that needs one from them. There is no
    canvas, so no `width` and `height`: `max_width` and `max_height` are the pixels
    the picture is shrunk to fit inside, its shape kept (a smaller one comes as it is).
    As soon as a picture is given the page calls `save_tool` with `save_arguments`
    plus the picture under `picture_argument`, as `{"mimeType": ..., "data": ...}` with
    the file in base64: a PNG when part of the picture is transparent, a JPEG
    otherwise. `read_picture` opens it. `image` and `image_tool` are, as in the other
    modes, the picture the page opens with: here the one already given, if any.

    `save_url` (a picture only) is an https or http URL the page sends the file to
    first, as the body of a POST. Its answer is read as the save tool's. The save tool
    is called only when the request cannot be made at all, which is the case wherever
    the chat program does not let the page connect to that host.
    """
    if mode not in ("mask", "sketch", "picture"):
        raise ValueError("mode must be mask, sketch or picture")
    if mode == "picture":
        drawing = {"width": width, "height": height, "tools": tools, "brush": brush, "regions": regions,
                   "strokes_resource": strokes_resource,
                   "strokes_argument": None if strokes_argument == "strokes" else strokes_argument}
        for name, value in drawing.items():
            if value is not None:
                raise ValueError(f"{name} is not for a picture")
        if max_width is None or max_height is None:
            raise ValueError("a picture needs max_width and max_height")
        if save_url is not None:
            address = urlsplit(save_url)
            if address.scheme not in ("https", "http") or not address.netloc:
                raise ValueError("save_url must be an https or http URL")
        config: dict[str, Any] = {
            "version": 1, "mode": mode, "maxWidth": int(max_width), "maxHeight": int(max_height),
            "saveTool": {"name": save_tool, "arguments": dict(save_arguments or {})},
        }
        if picture_argument != "picture":
            config["pictureArgument"] = picture_argument
        if save_url is not None:
            config["saveUrl"] = save_url
        return _with_picture_and_labels(config, image, image_mime, image_tool, image_arguments, hint, saved)
    given = {"max_width": max_width, "max_height": max_height, "save_url": save_url,
             "picture_argument": None if picture_argument == "picture" else picture_argument}
    for name, value in given.items():
        if value is not None:
            raise ValueError(f"{name} is for a picture")
    if width is None or height is None:
        raise ValueError("a mask or a sketch needs width and height")
    if mode == "mask" and image is None and image_tool is None:
        raise ValueError("a mask needs image or image_tool")
    if tools is not None and (not tools or any(tool not in TOOLS for tool in tools)):
        raise ValueError(f"tools must be some of {', '.join(TOOLS)}")
    if regions is not None and mode != "mask":
        raise ValueError("regions are for a mask")
    _check_brush(brush)
    _check_regions(regions)
    config = {
        "version": 1, "mode": mode, "width": int(width), "height": int(height),
        "saveTool": {"name": save_tool, "arguments": dict(save_arguments or {})},
    }
    if strokes_argument != "strokes":
        config["strokesArgument"] = strokes_argument
    if strokes_resource:
        config["strokesResource"] = strokes_resource
    _with_picture_and_labels(config, image, image_mime, image_tool, image_arguments, hint, saved)
    if tools is not None:
        config["tools"] = list(tools)
    if brush is not None:
        config["brush"] = dict(brush)
    if regions is not None:
        config["regions"] = dict(regions)
    return config


def _with_picture_and_labels(config: dict[str, Any], image: bytes | None, image_mime: str, image_tool: str | None,
                             image_arguments: dict[str, Any] | None, hint: str | None,
                             saved: str | None) -> dict[str, Any]:
    """Adds to `config` what every mode has: the picture the page opens with, and the labels."""
    if image is not None:
        config["image"] = {"mimeType": image_mime, "data": base64.b64encode(image).decode("ascii")}
    if image_tool is not None:
        config["imageTool"] = {"name": image_tool, "arguments": dict(image_arguments or {})}
    labels = {key: value for key, value in (("hint", hint), ("saved", saved)) if value}
    if labels:
        config["labels"] = labels
    return config


def _check_brush(brush: dict[str, int] | None) -> None:
    """The page's own rules, so a mistake shows here and not when the page opens."""
    if brush is None:
        return
    for key, value in brush.items():
        if key not in ("size", "min", "max"):
            raise ValueError("brush takes size, min and max")
        if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 2048:
            raise ValueError(f"brush {key} must be a whole number from 1 to 2048")
    low, size, high = brush.get("min"), brush.get("size"), brush.get("max")
    given = [value for value in (low, size, high) if value is not None]
    if given != sorted(given):
        raise ValueError("brush needs min <= size <= max")


def _check_regions(regions: dict[str, Any] | None) -> None:
    if regions is None:
        return
    names = regions.get("names", [])
    if (not isinstance(names, list) or any(not isinstance(name, str) or not name.strip() for name in names)
            or len({name.strip() for name in names}) != len(names)):
        raise ValueError("regions names must be a list of names that differ")
    most = regions.get("max", REGIONS_MAX)
    if not isinstance(most, int) or isinstance(most, bool) or not 1 <= most <= REGIONS_MAX:
        raise ValueError(f"regions max must be a whole number from 1 to {REGIONS_MAX}")
    if len(names) > most:
        raise ValueError("regions has more names than max")


def tool_result(config: dict[str, Any], **told: Any) -> tuple[str, dict[str, Any]]:
    """The two halves of the answer of the tool that opens the page: the JSON text of
    its result and its `_meta`.

    The whole config, picture included, goes in `_meta`. The text carries the config
    without the picture, for a chat program that does not pass `_meta` on; such a page
    then gets the picture through `imageTool`. `told` is added to the text for the
    language model to read (a `message`, an id).
    """
    light = {key: value for key, value in config.items() if key != "image"}
    return json.dumps({**told, CONFIG_KEY: light}), {CONFIG_KEY: config}
