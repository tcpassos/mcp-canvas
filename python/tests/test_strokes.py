import base64
import io
import json

import pytest
from PIL import Image

import mcp_canvas
from mcp_canvas import (CONFIG_KEY, PictureError, StrokeError, canvas_config, canvas_size, draw_mask,
                        draw_regions, draw_sketch, feather, page, read_picture, shrink_for_canvas, tool_result)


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


@pytest.mark.parametrize("bad", ["", "  ", "nonsense", "10:1,1;oops", "10:1,1;", "0:5,5", "10e:50,50", "10:99999,5"])
def test_what_cannot_be_used_is_refused(bad):
    with pytest.raises(StrokeError):
        draw_mask(bad, (256, 256))


def test_an_area_is_filled_leaves_its_hole_and_can_take_paint_away():
    mask = draw_mask("a:100,100 300,100 300,300 100,300|180,180 220,180 220,220 180,220", (512, 512))
    assert [mask.getpixel(p) for p in ((150, 150), (200, 200), (50, 50), (100, 100))] == [255, 0, 0, 255]
    cut = draw_mask("a:100,100 300,100 300,300 100,300;ae:90,90 200,90 200,200 90,200", (512, 512))
    assert cut.getpixel((150, 150)) == 0 and cut.getpixel((250, 250)) == 255
    with pytest.raises(StrokeError, match="three points"):
        draw_mask("a:1,1 2,2", (512, 512))
    with pytest.raises(StrokeError, match="leaves the canvas"):
        draw_mask("a:1,1 900,2 5,5", (512, 512))


def test_invert_turns_over_what_is_painted_so_far():
    mask = draw_mask("40:100,100;i;40:400,400", (512, 512))
    assert [mask.getpixel(p) for p in ((100, 100), (300, 300), (400, 400))] == [0, 255, 255]


def test_one_mask_per_region_and_all_of_them_together():
    text = "hair=40:100,100\ncoat=a:300,300 400,300 400,400 300,400;40e:100,100"
    regions = draw_regions(text, (512, 512))
    assert [name for name, _ in regions] == ["hair", "coat"]
    assert regions[0][1].getpixel((100, 100)) == 255 and regions[0][1].getpixel((350, 350)) == 0
    assert regions[1][1].getpixel((100, 100)) == 0 and regions[1][1].getpixel((350, 350)) == 255
    merged = draw_mask(text, (512, 512))
    assert [merged.getpixel(p) for p in ((100, 100), (350, 350), (250, 250))] == [255, 255, 0]
    assert [name for name, _ in draw_regions("40:100,100", (512, 512))] == [""]
    with pytest.raises(StrokeError):
        draw_regions("hair=40:100,100\n40:5,5", (512, 512))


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
    assert "strokesResource" not in config
    kept = canvas_config("sketch", 64, 64, save_tool="save_sketch", strokes_resource="my://strokes/s1")
    assert kept["strokesResource"] == "my://strokes/s1"


def test_config_carries_tools_brush_and_regions():
    config = canvas_config("mask", 640, 480, save_tool="s", image_tool="i", tools=["brush", "eraser"],
                           brush={"size": 24}, regions={"names": ["hair"]})
    assert config["tools"] == ["brush", "eraser"] and config["brush"] == {"size": 24}
    assert config["regions"] == {"names": ["hair"]}
    with pytest.raises(ValueError):
        canvas_config("mask", 10, 10, save_tool="s", image_tool="i", tools=["spray"])
    with pytest.raises(ValueError):
        canvas_config("sketch", 10, 10, save_tool="s", regions={})
    for bad in ({"brush": {"size": 9999}}, {"brush": {"min": 50, "max": 20}}, {"regions": {"max": 9}},
                {"regions": {"names": ["a", "a"]}}, {"regions": {"names": ["a", "b"], "max": 1}}):
        with pytest.raises(ValueError):
            canvas_config("mask", 10, 10, save_tool="s", image_tool="i", **bad)


def test_a_mask_config_needs_its_picture():
    with pytest.raises(ValueError):
        canvas_config("mask", 10, 10, save_tool="s")
    assert canvas_config("sketch", 10, 10, save_tool="s")["mode"] == "sketch"


def test_a_picture_config():
    config = canvas_config("picture", max_width=1024, max_height=768, save_tool="save_picture",
                           save_arguments={"id": "p1"})
    assert config == {"version": 1, "mode": "picture", "maxWidth": 1024, "maxHeight": 768,
                      "saveTool": {"name": "save_picture", "arguments": {"id": "p1"}}}
    full = canvas_config("picture", max_width=1024, max_height=768, save_tool="save_picture",
                         save_url="https://my.example/pictures/p1", picture_argument="photo", image=b"jpeg",
                         image_tool="given_picture", image_arguments={"id": "p1"}, hint="Give a photo.", saved="Got it.")
    assert full["saveUrl"] == "https://my.example/pictures/p1" and full["pictureArgument"] == "photo"
    assert full["image"] == {"mimeType": "image/jpeg", "data": "anBlZw=="}
    assert full["imageTool"] == {"name": "given_picture", "arguments": {"id": "p1"}}
    assert full["labels"] == {"hint": "Give a photo.", "saved": "Got it."}
    text, meta = tool_result(full)
    assert "image" not in json.loads(text)[CONFIG_KEY] and meta[CONFIG_KEY]["image"]


def test_a_picture_config_takes_nothing_that_is_for_drawing_and_the_reverse():
    box = {"max_width": 10, "max_height": 10}
    for drawing in ({"width": 10}, {"height": 10}, {"tools": ["brush"]}, {"brush": {"size": 8}}, {"regions": {}},
                    {"strokes_argument": "lines"}, {"strokes_resource": "my://strokes/s1"}):
        with pytest.raises(ValueError, match="not for a picture"):
            canvas_config("picture", save_tool="s", **box, **drawing)
    with pytest.raises(ValueError, match="not for a picture"):
        canvas_config("picture", 10, 10, save_tool="s")
    with pytest.raises(ValueError, match="max_width and max_height"):
        canvas_config("picture", save_tool="s", max_width=10)
    for bad in ("ftp://files.example/in", "/pictures", "https://", "pictures"):
        with pytest.raises(ValueError, match="save_url"):
            canvas_config("picture", save_tool="s", save_url=bad, **box)
    assert canvas_config("picture", save_tool="s", save_url="http://localhost:8000/in", **box)["saveUrl"]
    for given in ({"save_url": "https://my.example/in"}, {"picture_argument": "photo"}, {"max_width": 10}):
        with pytest.raises(ValueError, match="is for a picture"):
            canvas_config("sketch", 10, 10, save_tool="s", **given)
    with pytest.raises(ValueError, match="width and height"):
        canvas_config("sketch", save_tool="s")
    with pytest.raises(ValueError, match="mode"):
        canvas_config("photo", 10, 10, save_tool="s")


def test_read_picture_takes_what_the_save_tool_or_the_post_gets():
    def file(image, kind):
        buffer = io.BytesIO()
        image.save(buffer, format=kind)
        return buffer.getvalue()
    jpeg = file(Image.new("RGB", (64, 48), "red"), "JPEG")
    for sent in ({"mimeType": "image/jpeg", "data": base64.b64encode(jpeg).decode("ascii")}, jpeg):
        picture = read_picture(sent)
        assert (picture.size, picture.mode, picture.format) == ((64, 48), "RGB", "JPEG")
        assert picture.getpixel((32, 24))[0] > 200
    clear = read_picture(file(Image.new("RGBA", (8, 8), (0, 0, 255, 0)), "PNG"))
    assert (clear.mode, clear.format, clear.getpixel((4, 4))) == ("RGBA", "PNG", (0, 0, 255, 0))
    for bad in ({}, {"data": "not base64!"}, {"data": "bm90IGEgcGljdHVyZQ=="}, {"data": 3}, "words", b"", b"not a picture",
                file(Image.new("RGB", (8, 8)), "GIF")):
        with pytest.raises(PictureError):
            read_picture(bad)


def test_version():
    assert mcp_canvas.__version__ == "0.1.0"
