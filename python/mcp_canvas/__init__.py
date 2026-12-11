"""mcp-canvas for a Python MCP server: the page, the config it reads, and what it
sends back turned into images.

    from mcp_canvas import RESOURCE_MIME, page, canvas_config, tool_result, draw_mask

Serve `page()` as a `ui://` resource with `RESOURCE_MIME`, answer the tool that opens
it with `tool_result(canvas_config(...))`, and in the save tool turn the `strokes`
text into an image with `draw_mask`, `draw_regions` or `draw_sketch`. In picture
mode the user draws nothing: the save tool gets the picture they gave, as
`{"mimeType": ..., "data": ...}`, and `read_picture` opens it.
"""
from mcp_canvas.config import CONFIG_KEY, TOOLS, canvas_config, tool_result
from mcp_canvas.page import RESOURCE_MIME, page
from mcp_canvas.picture import PictureError, read_picture
from mcp_canvas.strokes import (
    CANVAS_MAX_SIDE,
    StrokeError,
    canvas_size,
    draw_mask,
    draw_regions,
    draw_sketch,
    feather,
    shrink_for_canvas,
)

__version__ = "0.1.0"

__all__ = [
    "CANVAS_MAX_SIDE", "CONFIG_KEY", "PictureError", "RESOURCE_MIME", "StrokeError", "TOOLS", "canvas_config",
    "canvas_size", "draw_mask", "draw_regions", "draw_sketch", "feather", "page", "read_picture",
    "shrink_for_canvas", "tool_result",
]
