"""What the page sends back in picture mode: the picture the user gave.

The page shrinks it to fit the config's `maxWidth` and `maxHeight` and sends it as a
file: a PNG when part of the picture is transparent, a JPEG otherwise. The save tool
gets it as `{"mimeType": ..., "data": ...}`, the file in base64; `save_url` gets the
file itself, as the body of a POST.
"""
from __future__ import annotations

import base64
import binascii
import io
from collections.abc import Mapping
from typing import Any

from PIL import Image


class PictureError(ValueError):
    """The picture the page sent cannot be used."""


def read_picture(picture: Mapping[str, Any] | bytes) -> Image.Image:
    """The picture the page sent, as an image: `picture` is what the save tool gets,
    `{"mimeType": ..., "data": ...}`, or the bytes posted to `save_url`.

    The image is as the user gave it but for its size: a PNG keeps what is transparent
    in it (mode `RGBA`); its `format` is `"PNG"` or `"JPEG"`."""
    try:
        posted = isinstance(picture, (bytes, bytearray))
        data = bytes(picture) if posted else base64.b64decode(picture["data"], validate=True)
        image = Image.open(io.BytesIO(data), formats=["JPEG", "PNG"])
        image.load()
    except (binascii.Error, KeyError, TypeError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise PictureError("the picture must be a JPEG or a PNG, as {mimeType, data} or as bytes") from exc
    return image
