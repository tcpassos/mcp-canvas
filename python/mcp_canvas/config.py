"""What the server tells the page: see `schema/config.schema.json`."""
from __future__ import annotations

import base64
import json
from typing import Any, Literal

#: The key the config travels under, in `_meta` and in the tool's JSON text.
CONFIG_KEY = "mcp-canvas"


def canvas_config(
    mode: Literal["mask", "sketch"],
    width: int,
    height: int,
    *,
    save_tool: str,
    save_arguments: dict[str, Any] | None = None,
    image: bytes | None = None,
    image_mime: str = "image/jpeg",
    image_tool: str | None = None,
    image_arguments: dict[str, Any] | None = None,
    strokes_argument: str = "strokes",
    hint: str | None = None,
    saved: str | None = None,
) -> dict[str, Any]:
    """A config for the page.

    `mode` is `mask` (paint over a picture) or `sketch` (draw on a blank sheet);
    `width` and `height` are the canvas in pixels, and the strokes come back in those
    pixels. On Done the page calls `save_tool` with `save_arguments` plus the strokes
    as text under `strokes_argument`.

    A mask needs its picture: pass `image` (the bytes; they travel in `_meta`, which a
    chat program does not show the language model), `image_tool` (a tool the page
    calls to get it, for chat programs that drop `_meta`), or both.
    """
    if mode not in ("mask", "sketch"):
        raise ValueError("mode must be mask or sketch")
    if mode == "mask" and image is None and image_tool is None:
        raise ValueError("a mask needs image or image_tool")
    config: dict[str, Any] = {
        "version": 1, "mode": mode, "width": int(width), "height": int(height),
        "saveTool": {"name": save_tool, "arguments": dict(save_arguments or {})},
    }
    if strokes_argument != "strokes":
        config["strokesArgument"] = strokes_argument
    if image is not None:
        config["image"] = {"mimeType": image_mime, "data": base64.b64encode(image).decode("ascii")}
    if image_tool is not None:
        config["imageTool"] = {"name": image_tool, "arguments": dict(image_arguments or {})}
    labels = {key: value for key, value in (("hint", hint), ("saved", saved)) if value}
    if labels:
        config["labels"] = labels
    return config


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
