"""The example server, driven over stdio the way a chat program and the page drive it."""
import asyncio
import base64
import io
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


def test_give_picture_then_the_page_saves_what_the_user_gave(folder):
    def sent(image, kind):
        buffer = io.BytesIO()
        image.save(buffer, format=kind)
        return {"mimeType": f"image/{kind.lower()}", "data": base64.b64encode(buffer.getvalue()).decode("ascii")}

    async def body(session):
        opened = await session.call_tool("give_picture", {})
        config = opened.meta["mcp-canvas"]
        assert (config["mode"], config["maxWidth"], config["maxHeight"]) == ("picture", 1024, 1024)
        assert "width" not in config
        assert json.loads(opened.content[0].text)["picture_id"] == config["saveTool"]["arguments"]["picture_id"]
        stored, save = config["imageTool"], config["saveTool"]
        before = await session.call_tool(stored["name"], stored["arguments"])
        assert not before.is_error and [block.type for block in before.content] == ["text"]
        first = await session.call_tool(
            save["name"], {**save["arguments"], "picture": sent(Image.new("RGB", (640, 480), "red"), "JPEG")})
        assert ".jpg" in json.loads(first.content[0].text)["message"]
        again = await session.call_tool(
            save["name"], {**save["arguments"], "picture": sent(Image.new("RGBA", (64, 48), (0, 0, 255, 0)), "PNG")})
        after = await session.call_tool(stored["name"], stored["arguments"])
        assert [block.type for block in after.content] == ["text", "image"] and after.content[1].mime_type == "image/png"
        refused = await session.call_tool(
            save["name"], {**save["arguments"], "picture": {"mimeType": "image/png", "data": "bm90IGEgcGljdHVyZQ=="}})
        assert "JPEG or a PNG" in json.loads(refused.content[0].text)["error"]
        return json.loads(again.content[0].text)["message"]
    name = run(folder, body).split(" as ")[1].split(".png")[0] + ".png"
    saved = Image.open(folder / name)
    assert saved.size == (64, 48) and saved.getpixel((32, 24))[3] == 0, "what was transparent still is"
    assert [path.name for path in folder.glob("picture-*")] == [name], "the second picture replaced the first"


def test_the_tools_carry_what_a_chat_program_reads(folder):
    async def body(session):
        return {tool.name: tool for tool in (await session.list_tools()).tools}
    tools = run(folder, body)
    assert tools["mark_area"].meta["ui"]["resourceUri"] == "ui://mcp-canvas/canvas"
    assert tools["save_mask"].meta["ui"]["visibility"] == ["app"]
    assert tools["give_picture"].meta["ui"]["resourceUri"] == "ui://mcp-canvas/canvas"
    assert tools["save_picture"].meta["ui"]["visibility"] == ["app"]
