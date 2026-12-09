"""The page itself: one self-contained HTML file, built from the TypeScript sources."""
from __future__ import annotations

from importlib import resources

#: The MIME type an MCP App resource is served with.
RESOURCE_MIME = "text/html;profile=mcp-app"


def page() -> str:
    """The canvas page, to serve as a `ui://` resource."""
    return resources.files("mcp_canvas").joinpath("canvas.html").read_text(encoding="utf-8")
