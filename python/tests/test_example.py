"""The example server, driven over stdio the way a chat program and the page drive it."""
import asyncio
import json
import sys
from pathlib import Path

import pytest
from PIL import Image

pytest.importorskip("mcp")
from mcp import ClientSession, StdioServerParameters  # noqa: E402
from mcp.client.stdio import stdio_client  # noqa: E402

EXAMPLE = Path(__file__).resolve().parents[2] / "examples" / "server.py"


def run(folder: Path, body):
    async def main():
        params = StdioServerParameters(command=sys.executable, args=[str(EXAMPLE), str(folder)])
        async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
            await session.initialize()
            return await body(session)
    return asyncio.run(main())


@pytest.fixture
def folder(tmp_path):
    Image.new("RGB", (1600, 1200), "grey").save(tmp_path / "cat.png")
    return tmp_path


def test_mark_area_then_the_page_saves_a_mask(folder):
    async def body(session):
        opened = await session.call_tool("mark_area", {"name": "cat.png"})
        assert not opened.is_error
        told = json.loads(opened.content[0].text)
        config = opened.meta["mcp-canvas"]
        assert (config["width"], config["height"]) == (1024, 768) and config["image"]["data"]
        assert "image" not in told["mcp-canvas"] and "brush" in told["message"]
        save = config["saveTool"]
        answer = await session.call_tool(save["name"], {**save["arguments"], "strokes": "80:512,384"})
        assert "cat.mask.png" in json.loads(answer.content[0].text)["message"]
        picture = await session.call_tool(config["imageTool"]["name"], config["imageTool"]["arguments"])
        assert [block.type for block in picture.content] == ["text", "image"]
        page = await session.read_resource("ui://mcp-canvas/canvas")
        assert page.contents[0].mime_type == "text/html;profile=mcp-app"
        assert page.contents[0].text.lstrip().lower().startswith("<!doctype html>")
    run(folder, body)
    mask = Image.open(folder / "cat.mask.png")
    assert mask.size == (1600, 1200) and mask.getpixel((800, 600)) == 255 and mask.getpixel((10, 10)) == 0


def test_a_picture_outside_the_folder_is_refused(folder):
    async def body(session):
        assert (await session.call_tool("mark_area", {"name": "../secret.png"})).is_error
    run(folder, body)


def test_sketch_then_the_page_saves_a_drawing(folder):
    async def body(session):
        opened = await session.call_tool("sketch", {})
        save = opened.meta["mcp-canvas"]["saveTool"]
        answer = await session.call_tool(save["name"], {**save["arguments"], "strokes": "4:10,10 700,700"})
        return json.loads(answer.content[0].text)["message"]
    name = run(folder, body).split(" as ")[1].split(".png")[0] + ".png"
    assert Image.open(folder / name).getpixel((300, 300)) == (0, 0, 0)


def test_the_tools_carry_what_a_chat_program_reads(folder):
    async def body(session):
        return {tool.name: tool for tool in (await session.list_tools()).tools}
    tools = run(folder, body)
    assert tools["mark_area"].meta["ui"]["resourceUri"] == "ui://mcp-canvas/canvas"
    assert tools["save_mask"].meta["ui"]["visibility"] == ["app"]
