import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { parseConfig, parsePictureConfig } from "../../src/core/config.js";
import { canvasConfig, toolResult } from "../../src/server/config.js";
import { encodePng } from "../../src/server/png.js";
import { canvasSize, drawMask, drawRegions, drawSketch, type GrayImage, StrokeError } from "../../src/server/strokes.js";

const at = (image: GrayImage, x: number, y: number): number | undefined => image.data[y * image.width + x];
const square = { width: 512, height: 512 };

/** Reads back a PNG written by `encodePng`: its size and its pixels. */
function decodePng(png: Uint8Array): GrayImage {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const idatLength = view.getUint32(33);
  const rows = inflateSync(png.subarray(41, 41 + idatLength));
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) data.set(rows.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)), y * width);
  return { width, height, data };
}

describe("strokes drawn on the server", () => {
  it("paints white, and an eraser takes it back", () => {
    const mask = drawMask("40:100,100 300,100", square);
    expect(at(mask, 200, 100)).toBe(255);
    expect(at(mask, 200, 300)).toBe(0);
    const erased = drawMask("40:100,100 300,100;60e:200,100", square);
    expect(at(erased, 200, 100)).toBe(0);
    expect(at(erased, 110, 100)).toBe(255);
  });
  it("has round ends of the brush's width", () => {
    const mask = drawMask("40:100,100", square);
    expect(at(mask, 100 + 19, 100)).toBe(255);
    expect(at(mask, 100 + 21, 100)).toBe(0);
    expect(at(mask, 100 + 15, 100 + 15)).toBe(0); // a circle, not a square
  });
  it("scales from the canvas to the image", () => {
    const mask = drawMask("20:512,256", { width: 2048, height: 1024 });
    expect(at(mask, 1024, 512)).toBe(255);
    expect(at(mask, 1024 + 30, 512)).toBe(0);
    expect(at(drawMask("10:50,50", { width: 400, height: 400 }, { canvas: { width: 100, height: 100 } }), 200, 200)).toBe(255);
  });
  it("sizes the canvas as the Python package does", () => {
    const cases: [number, number, number, number][] = [
      [2048, 1024, 1024, 512], [1600, 1200, 1024, 768], [1024, 1280, 819, 1024], [896, 1152, 796, 1024],
      [3000, 1999, 1024, 682], [1025, 1, 1024, 1], [500, 400, 500, 400], [1, 5000, 1, 1024], [1365, 2048, 682, 1024],
    ];
    for (const [width, height, w, h] of cases) expect(canvasSize({ width, height })).toEqual({ width: w, height: h });
  });
  it.each(["", "  ", "nonsense", "10:1,1;oops", "10:1,1;", "0:5,5", "10e:50,50", "10:99999,5"])("refuses %j", (bad) => {
    expect(() => drawMask(bad, { width: 256, height: 256 })).toThrow(StrokeError);
  });
  it("fills an area, leaves its hole, and takes paint away with an erasing one", () => {
    const mask = drawMask("a:100,100 300,100 300,300 100,300|180,180 220,180 220,220 180,220", square);
    expect([at(mask, 150, 150), at(mask, 200, 200), at(mask, 50, 50), at(mask, 100, 100)]).toEqual([255, 0, 0, 255]);
    const cut = drawMask("a:100,100 300,100 300,300 100,300;ae:90,90 200,90 200,200 90,200", square);
    expect([at(cut, 150, 150), at(cut, 250, 250)]).toEqual([0, 255]);
    expect(() => drawMask("a:1,1 2,2", square)).toThrow(/three points/);
    expect(() => drawMask("a:1,1 900,2 5,5", square)).toThrow(/leaves the canvas/);
  });
  it("inverts what is painted so far", () => {
    const mask = drawMask("40:100,100;i;40:400,400", square);
    expect([at(mask, 100, 100), at(mask, 300, 300), at(mask, 400, 400)]).toEqual([0, 255, 255]);
  });
  it("gives one mask per region, and all of them together as one", () => {
    const text = "hair=40:100,100\ncoat=a:300,300 400,300 400,400 300,400;40e:100,100";
    const regions = drawRegions(text, square);
    expect(regions.map((region) => region.name)).toEqual(["hair", "coat"]);
    expect([at(regions[0]!.mask, 100, 100), at(regions[0]!.mask, 350, 350)]).toEqual([255, 0]);
    expect([at(regions[1]!.mask, 100, 100), at(regions[1]!.mask, 350, 350)]).toEqual([0, 255]);
    const all = drawMask(text, square);
    expect([at(all, 100, 100), at(all, 350, 350), at(all, 250, 250)]).toEqual([255, 255, 0]);
    expect(drawRegions("40:100,100", square).map((region) => region.name)).toEqual([""]);
    expect(() => drawRegions("hair=40:100,100\n40:5,5", square)).toThrow(StrokeError);
  });
  it("draws a sketch as dark lines on white", () => {
    const sketch = drawSketch("6:10,10 200,10", { width: 256, height: 256 });
    expect(at(sketch, 100, 10)).toBe(0);
    expect(at(sketch, 100, 100)).toBe(255);
  });
  it("writes a PNG that reads back the same", () => {
    const mask = drawMask("30:40,40 90,70", { width: 128, height: 96 });
    const png = encodePng(mask);
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const back = decodePng(png);
    expect(back.width).toBe(128);
    expect(back.height).toBe(96);
    expect(Buffer.from(back.data).equals(Buffer.from(mask.data))).toBe(true);
  });
});

describe("the config a server writes", () => {
  it("is one the page accepts, with the picture only in _meta", () => {
    const config = canvasConfig({
      mode: "mask", width: 640, height: 480, image: new TextEncoder().encode("jpeg"),
      imageTool: "canvas_image", imageArguments: { id: "g1" }, saveTool: "save_mask", saveArguments: { id: "g1" },
      hint: "Paint it.",
    });
    expect(config.image).toEqual({ mimeType: "image/jpeg", data: "anBlZw==" });
    expect(parseConfig(config).saveTool).toEqual({ name: "save_mask", arguments: { id: "g1" } });
    const { text, meta } = toolResult(config, { message: "Ask the user." });
    const told = JSON.parse(text) as Record<string, Record<string, unknown>>;
    expect(told["message"]).toBe("Ask the user.");
    expect(told["mcp-canvas"]).not.toHaveProperty("image");
    expect(meta["mcp-canvas"]).toHaveProperty("image");
  });
  it("carries the tools, the brush and the regions, and refuses what the page would", () => {
    const options = { mode: "mask", width: 640, height: 480, imageTool: "canvas_image", saveTool: "save_mask" } as const;
    const config = canvasConfig({ ...options, tools: ["brush", "eraser"], brush: { size: 24 }, regions: { names: ["hair"] } });
    expect(parseConfig(config)).toMatchObject({ tools: ["brush", "eraser"], brush: { size: 24 }, regions: { names: ["hair"] } });
    expect(canvasConfig({ ...options, strokesResource: "my://strokes/g1" }).strokesResource).toBe("my://strokes/g1");
    expect(canvasConfig(options)).not.toHaveProperty("strokesResource");
    expect(() => canvasConfig({ ...options, brush: { size: 9999 } })).toThrow(/brush/);
    expect(() => canvasConfig({ ...options, mode: "sketch", regions: {} })).toThrow(/mask/);
  });
  it("writes a picture mode config, and keeps what is for drawing out of it", () => {
    const options = { mode: "picture", maxWidth: 1024, maxHeight: 1024, saveTool: "save_picture", saveArguments: { id: "p1" } } as const;
    expect(canvasConfig(options)).toEqual({
      version: 1, mode: "picture", maxWidth: 1024, maxHeight: 1024, saveTool: { name: "save_picture", arguments: { id: "p1" } },
    });
    const config = canvasConfig({
      ...options, saveUrl: "https://my.example/pictures/p1", pictureArgument: "photo",
      image: new TextEncoder().encode("jpeg"), imageTool: "given_picture", imageArguments: { id: "p1" }, hint: "Give a photo.",
    });
    expect(parsePictureConfig(config)).toMatchObject({
      saveUrl: "https://my.example/pictures/p1", pictureArgument: "photo", image: { mimeType: "image/jpeg", data: "anBlZw==" },
      imageTool: { name: "given_picture", arguments: { id: "p1" } }, labels: { hint: "Give a photo." },
    });
    const { text, meta } = toolResult(config);
    expect((JSON.parse(text) as Record<string, unknown>)["mcp-canvas"]).not.toHaveProperty("image");
    expect(meta["mcp-canvas"]).toHaveProperty("image");
    expect(() => canvasConfig({ ...options, saveUrl: "file:///tmp/in" })).toThrow(/saveUrl/);
    expect(() => canvasConfig({ ...options, maxWidth: 0 })).toThrow(/maxWidth/);
    // From code that is not type-checked, a field of the other kind is a mistake that is told.
    const loose = canvasConfig as unknown as (options: Record<string, unknown>) => unknown;
    for (const drawing of [{ width: 640 }, { tools: ["brush"] }, { brush: { size: 8 } }, { regions: {} }, { strokesArgument: "lines" }, { strokesResource: "my://s" }]) {
      expect(() => loose({ ...options, ...drawing })).toThrow(/not for a picture/);
    }
    const sketch = { mode: "sketch", width: 64, height: 64, saveTool: "save_sketch" };
    for (const given of [{ saveUrl: "https://my.example/in" }, { pictureArgument: "photo" }, { maxWidth: 64 }]) {
      expect(() => loose({ ...sketch, ...given })).toThrow(/is for a picture/);
    }
  });
  it("refuses a mask with no picture", () => {
    expect(() => canvasConfig({ mode: "mask", width: 10, height: 10, saveTool: "s" })).toThrow(/image/);
  });
});

describe("the example server, over stdio", () => {
  it("opens the page, serves it, and saves what the page sends", async () => {
    const folder = mkdtempSync(join(tmpdir(), "mcp-canvas-example-"));
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["examples/server.ts", folder] }));
    try {
      const tools = Object.fromEntries((await client.listTools()).tools.map((tool) => [tool.name, tool]));
      expect(tools["mark_area"]?._meta).toMatchObject({ ui: { resourceUri: "ui://mcp-canvas/canvas" } });
      expect(tools["save_mask"]?._meta).toMatchObject({ ui: { visibility: ["app"] } });

      const resource = await client.readResource({ uri: "ui://mcp-canvas/canvas" });
      const served = resource.contents[0];
      expect(served?.mimeType).toBe("text/html;profile=mcp-app");
      expect(served && "text" in served ? served.text.toLowerCase() : "").toContain("<!doctype html>");

      const opened = await client.callTool({ name: "mark_area", arguments: {} });
      const config = parseConfig((opened._meta as Record<string, unknown>)["mcp-canvas"]);
      expect(config.image?.mimeType).toBe("image/png");
      const saved = await client.callTool({
        name: config.saveTool.name, arguments: { ...config.saveTool.arguments, strokes: "60:320,240" },
      });
      expect(JSON.stringify(saved.content)).toContain("card.mask.png");
      const mask = decodePng(readFileSync(join(folder, "card.mask.png")));
      expect([mask.width, mask.height, at(mask, 320, 240), at(mask, 5, 5)]).toEqual([640, 480, 255, 0]);

      const refused = await client.callTool({ name: "save_mask", arguments: { strokes: "nonsense" } });
      expect(JSON.stringify(refused.content)).toContain("size:x,y");

      expect(tools["give_picture"]?._meta).toMatchObject({ ui: { resourceUri: "ui://mcp-canvas/canvas" } });
      expect(tools["save_picture"]?._meta).toMatchObject({ ui: { visibility: ["app"] } });
      const asked = await client.callTool({ name: "give_picture", arguments: {} });
      const picture = parsePictureConfig((asked._meta as Record<string, unknown>)["mcp-canvas"]);
      expect(picture).toMatchObject({ maxWidth: 1024, maxHeight: 1024, pictureArgument: "picture" });
      const stored = { name: picture.imageTool!.name, arguments: { ...picture.imageTool!.arguments } };
      expect(JSON.stringify((await client.callTool(stored)).content)).not.toContain("image");
      const give = (mimeType: string, bytes: number[]) => client.callTool({
        name: picture.saveTool.name,
        arguments: { ...picture.saveTool.arguments, picture: { mimeType, data: Buffer.from(bytes).toString("base64") } },
      });
      const id = String(picture.saveTool.arguments["picture_id"]);
      const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
      expect(JSON.stringify((await give("image/jpeg", jpeg)).content)).toContain(`picture-${id}.jpg`);
      expect([...readFileSync(join(folder, `picture-${id}.jpg`))]).toEqual(jpeg);
      expect(JSON.stringify((await client.callTool(stored)).content)).toContain("image/jpeg");
      // Another picture replaces it, whatever kind of file each was.
      const png = [0x89, 0x50, 0x4e, 0x47, 4, 5];
      expect(JSON.stringify((await give("image/png", png)).content)).toContain(`picture-${id}.png`);
      expect([...readFileSync(join(folder, `picture-${id}.png`))]).toEqual(png);
      expect(existsSync(join(folder, `picture-${id}.jpg`))).toBe(false);
      expect(JSON.stringify((await client.callTool(stored)).content)).toContain("image/png");
      expect(JSON.stringify((await give("image/gif", [1, 2, 3])).content)).toContain("JPEG or a PNG");
      expect(JSON.stringify((await give("image/png", jpeg)).content)).toContain("JPEG or a PNG");
    } finally {
      await client.close();
    }
  }, 20_000);
});
