import json

import pytest
from PIL import Image

import mcp_canvas
from mcp_canvas import (CONFIG_KEY, StrokeError, canvas_config, canvas_size, draw_mask,
                        draw_sketch, feather, page, shrink_for_canvas, tool_result)


def test_the_page_is_one_self_contained_file():
    html = page()
    assert html.lstrip().lower().startswith("<!doctype html>")
    assert "<script" in html and 'src="' not in html and "<link" not in html


def test_a_stroke_paints_white_and_an_eraser_takes_it_back():
    mask = draw_mask("40:100,100 300,100", (512, 512))
    assert mask.getpixel((200, 100)) == 255 and mask.getpixel((200, 300)) == 0
    erased = draw_mask("40:100,100 300,100;60e:200,100", (512, 512))
    assert erased.getpixel((200, 100)) == 0 and erased.getpixel((110, 100)) == 255


def test_strokes_are_scaled_from_the_canvas_to_the_image():
    assert canvas_size((2048, 1024)) == (1024, 512)
    mask = draw_mask("20:512,256", (2048, 1024))
    assert mask.getpixel((1024, 512)) == 255
    assert mask.getpixel((1024 + 30, 512)) == 0


def test_a_canvas_of_its_own_size_is_respected():
    mask = draw_mask("10:50,50", (400, 400), canvas=(100, 100))
    assert mask.getpixel((200, 200)) == 255


@pytest.mark.parametrize("bad", ["", "  ", "nonsense", "10:1,1;oops", "0:5,5", "10e:50,50", "10:99999,5"])
def test_what_cannot_be_used_is_refused(bad):
    with pytest.raises(StrokeError):
        draw_mask(bad, (256, 256))


def test_a_sketch_is_dark_lines_on_white():
    sketch = draw_sketch("6:10,10 200,10", (256, 256))
    assert sketch.mode == "RGB"
    assert sketch.getpixel((100, 10)) == (0, 0, 0) and sketch.getpixel((100, 100)) == (255, 255, 255)


def test_feather_grows_and_softens():
    mask = draw_mask("40:128,128", (256, 256))
    soft = feather(mask, 8, 6)
    assert soft.getpixel((128, 128)) == 255
    assert 0 < soft.getpixel((128 + 20 + 10, 128)) < 255
    assert feather(mask, 0, 0).tobytes() == mask.tobytes()


def test_shrink_for_canvas_matches_canvas_size():
    data, width, height = shrink_for_canvas(Image.new("RGB", (3000, 1500), "red"))
    assert (width, height) == canvas_size((3000, 1500)) and data[:2] == b"\xff\xd8"


def test_config_and_tool_result():
    config = canvas_config("mask", 640, 480, save_tool="save_mask", save_arguments={"id": "g1"},
                           image=b"jpeg", image_tool="canvas_image", image_arguments={"id": "g1"},
                           hint="Paint it.")
    assert config["image"]["data"] == "anBlZw==" and config["labels"] == {"hint": "Paint it."}
    text, meta = tool_result(config, message="Ask the user to paint.")
    told = json.loads(text)
    assert told["message"] == "Ask the user to paint."
    assert "image" not in told[CONFIG_KEY] and told[CONFIG_KEY]["imageTool"]["name"] == "canvas_image"
    assert meta[CONFIG_KEY]["image"]["mimeType"] == "image/jpeg"


def test_a_mask_config_needs_its_picture():
    with pytest.raises(ValueError):
        canvas_config("mask", 10, 10, save_tool="s")
    assert canvas_config("sketch", 10, 10, save_tool="s")["mode"] == "sketch"


def test_version():
    assert mcp_canvas.__version__ == "0.1.0"
