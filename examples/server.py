"""A small MCP server that uses mcp-canvas, to try the page in a chat program and to
copy from. It marks areas of the images in a folder and takes drawings.

    pip install "mcp>=2" ./python
    python examples/server.py ./pictures          # stdio
    python examples/server.py ./pictures --http   # streamable HTTP

Tools for the assistant: `mark_area(name)`, `sketch()`. The page's own tools
(`canvas_image`, `save_mask`, `save_sketch`) are marked `visibility: ["app"]`, which a
chat program that follows MCP Apps keeps away from the language model.
"""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import Image, MCPServer
from mcp.types import CallToolResult, TextContent
from PIL import Image as PILImage

import mcp_canvas

FOLDER = Path(sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("-") else ".").resolve()
URI = "ui://mcp-canvas/canvas"
OPENS_PAGE = {"ui": {"resourceUri": URI}, "ui/resourceUri": URI}
PAGE_ONLY = {"ui": {"visibility": ["app"]}}
SHEET = (768, 768)

mcp = MCPServer("mcp-canvas-example")


@mcp.resource(URI, name="canvas", title="Canvas", mime_type=mcp_canvas.RESOURCE_MIME)
def canvas_page() -> str:
    return mcp_canvas.page()


def _picture(name: str) -> Path:
    path = (FOLDER / name).resolve()
    if path.parent != FOLDER or not path.is_file():
        raise FileNotFoundError(f"no picture '{name}' in the folder")
    return path


def _failed(error: Exception) -> CallToolResult:
    return CallToolResult(is_error=True, content=[TextContent(type="text", text=str(error))])


@mcp.tool(meta=OPENS_PAGE, structured_output=False)
def mark_area(name: str) -> CallToolResult:
    """Show a picture of the folder with a brush, for the user to paint an area of it.
    The mask is saved next to the picture as `<name>.mask.png`."""
    try:
        with PILImage.open(_picture(name)) as img:
            data, width, height = mcp_canvas.shrink_for_canvas(img)
    except (OSError, FileNotFoundError) as exc:
        return _failed(exc)
    config = mcp_canvas.canvas_config(
        "mask", width, height, image=data,
        image_tool="canvas_image", image_arguments={"name": name},
        save_tool="save_mask", save_arguments={"name": name})
    text, meta = mcp_canvas.tool_result(
        config, message="The picture is on screen with a brush. Ask the user to paint the area.")
    return CallToolResult(content=[TextContent(type="text", text=text)], meta=meta)


@mcp.tool(meta=PAGE_ONLY, structured_output=False)
def canvas_image(name: str) -> list[Any]:
    """For the canvas page, not for the assistant: the picture to paint over."""
    with PILImage.open(_picture(name)) as img:
        data, _, _ = mcp_canvas.shrink_for_canvas(img)
    return ["{}", Image(data=data, format="jpeg")]


@mcp.tool(meta=PAGE_ONLY, structured_output=False)
def save_mask(name: str, strokes: str) -> str:
    """For the canvas page, not for the assistant: store the painted area."""
    try:
        path = _picture(name)
        with PILImage.open(path) as img:
            mask = mcp_canvas.draw_mask(strokes, img.size)
    except (mcp_canvas.StrokeError, OSError, FileNotFoundError) as exc:
        return json.dumps({"error": str(exc)})
    target = path.with_suffix(".mask.png")
    mask.save(target)
    return json.dumps({"message": f"Area saved as {target.name}. Now say in the chat what to do with it."})


@mcp.tool(meta=OPENS_PAGE, structured_output=False)
def sketch() -> CallToolResult:
    """Show a blank sheet for the user to draw on. The drawing is saved in the folder
    as `sketch-<id>.png`."""
    sketch_id = uuid.uuid4().hex[:8]
    config = mcp_canvas.canvas_config("sketch", *SHEET, save_tool="save_sketch",
                                      save_arguments={"sketch_id": sketch_id})
    text, meta = mcp_canvas.tool_result(
        config, sketch_id=sketch_id, message="A blank sheet is on screen. Ask the user to draw.")
    return CallToolResult(content=[TextContent(type="text", text=text)], meta=meta)


@mcp.tool(meta=PAGE_ONLY, structured_output=False)
def save_sketch(sketch_id: str, strokes: str) -> str:
    """For the canvas page, not for the assistant: store the drawing."""
    if not sketch_id.isalnum():
        return json.dumps({"error": "not a sketch id"})
    try:
        drawing = mcp_canvas.draw_sketch(strokes, SHEET)
    except mcp_canvas.StrokeError as exc:
        return json.dumps({"error": str(exc)})
    target = FOLDER / f"sketch-{sketch_id}.png"
    drawing.save(target)
    return json.dumps({"message": f"Drawing saved as {target.name}. Now say in the chat what it is."})


if __name__ == "__main__":
    mcp.run("streamable-http" if "--http" in sys.argv else "stdio")
