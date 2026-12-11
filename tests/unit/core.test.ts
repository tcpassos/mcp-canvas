import { describe, expect, it } from "vitest";
import { ConfigError, findConfig, isPictureConfig, parseConfig, parsePictureConfig } from "../../src/core/config.js";
import { CanvasDocument } from "../../src/core/document.js";
import { fitInside } from "../../src/core/geometry.js";
import { area2, floodRings, simplify, trace } from "../../src/core/fill.js";
import { cleanName, decodeLayers, decodeMarks, encodeLayers, encodeMarks, type Mark } from "../../src/core/mark.js";
import { ellipse, rectangle, squared } from "../../src/core/shapes.js";
import { FIT, panBy, zoomAt } from "../../src/core/viewport.js";

const stroke = (x: number, erase = false): Mark => ({ kind: "stroke", size: 20, erase, points: [{ x, y: 0 }] });

describe("marks as text", () => {
  it("writes strokes the way a server reads them", () => {
    const marks: Mark[] = [
      { kind: "stroke", size: 40, erase: false, points: [{ x: 10.4, y: 20.6 }, { x: 30, y: 40 }] },
      { kind: "stroke", size: 12, erase: true, points: [{ x: 5, y: 5 }] },
    ];
    expect(encodeMarks(marks)).toBe("40:10,21 30,40;12e:5,5");
    expect(decodeMarks("40:10,21 30,40;12e:5,5")).toEqual([
      { ...marks[0], points: [{ x: 10, y: 21 }, { x: 30, y: 40 }] }, marks[1],
    ]);
    expect(decodeMarks("  ")).toEqual([]);
    expect(() => decodeMarks("nonsense")).toThrow();
  });

  it("writes areas with their rings, and an invert", () => {
    const marks: Mark[] = [
      { kind: "area", erase: false, rings: [rectangle({ x: 0, y: 0 }, { x: 10, y: 10 }), rectangle({ x: 2, y: 2 }, { x: 4, y: 4 })] },
      { kind: "invert" },
      { kind: "area", erase: true, rings: [[{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 3, y: 4 }]] },
    ];
    const text = encodeMarks(marks);
    expect(text).toBe("a:0,0 10,0 10,10 0,10|2,2 4,2 4,4 2,4;i;ae:1,1 5,1 3,4");
    expect(decodeMarks(text)).toEqual(marks);
    expect(() => decodeMarks("a:1,1 2,2")).toThrow(/three points/);
  });

  it("writes regions one per line, and leaves out the empty ones", () => {
    const layers = [
      { id: 1, name: "hair", color: 0, marks: [stroke(1)] },
      { id: 2, name: "empty", color: 1, marks: [] },
      { id: 3, name: "a=b; c", color: 2, marks: [stroke(2)] },
    ];
    expect(encodeLayers(layers, true)).toBe("hair=20:1,0\na b c=20:2,0");
    expect(encodeLayers(layers, false)).toBe("20:1,0;20:2,0");
    expect(decodeLayers("hair=20:1,0\na b c=20:2,0").map((layer) => layer.name)).toEqual(["hair", "a b c"]);
    expect(decodeLayers("20:1,0")).toEqual([{ name: "", marks: [stroke(1)] }]);
    expect(cleanName("  a\nvery long name that goes on and on  ")).toHaveLength(24);
  });
});

describe("document", () => {
  const fresh = (): CanvasDocument => {
    const doc = new CanvasDocument();
    doc.reset([{ name: "", color: 0 }]);
    return doc;
  };
  const marksOf = (doc: CanvasDocument): Mark[] => doc.layers.flatMap((layer) => [...layer.marks]);

  it("undoes and redoes", () => {
    const doc = fresh();
    doc.add(1, stroke(1));
    doc.add(1, stroke(2));
    expect(doc.undo()).toBe(true);
    expect(marksOf(doc)).toEqual([stroke(1)]);
    expect(doc.redo()).toBe(true);
    expect(marksOf(doc)).toHaveLength(2);
    expect(doc.redo()).toBe(false);
  });

  it("forgets what was undone once something new is drawn", () => {
    const doc = fresh();
    doc.add(1, stroke(1));
    doc.undo();
    doc.add(1, stroke(3));
    expect(doc.canRedo).toBe(false);
    expect(marksOf(doc)).toEqual([stroke(3)]);
  });

  it("clear is one step that undo takes back, and does nothing on an empty canvas", () => {
    const doc = fresh();
    doc.clear();
    expect(doc.canUndo).toBe(false);
    doc.add(1, stroke(1));
    doc.add(1, stroke(2));
    doc.clear();
    expect(doc.isEmpty).toBe(true);
    doc.undo();
    expect(marksOf(doc)).toHaveLength(2);
  });

  it("adds, renames and removes regions, each a step of its own", () => {
    const doc = fresh();
    const second = doc.addLayer("clothes", 1);
    doc.add(second, stroke(5));
    doc.renameLayer(second, "coat");
    expect(doc.layers.map((layer) => layer.name)).toEqual(["", "coat"]);
    doc.removeLayer(second);
    expect(doc.layers).toHaveLength(1);
    doc.removeLayer(1); // the last one stays
    expect(doc.layers).toHaveLength(1);
    doc.undo();
    expect(doc.layers[1]?.marks).toEqual([stroke(5)]);
    expect(doc.addLayer("more", 2)).not.toBe(second);
  });

  it("tells its listeners", () => {
    const doc = fresh();
    let calls = 0;
    const stop = doc.subscribe(() => calls++);
    doc.add(1, stroke(1));
    doc.undo();
    stop();
    doc.redo();
    expect(calls).toBe(2);
  });
});

describe("the bucket", () => {
  // A 12x10 canvas with a painted box outline from (2,2) to (8,7), one pixel wide.
  const width = 12;
  const height = 10;
  const box = new Uint8Array(width * height);
  for (let y = 2; y <= 7; y++) for (let x = 2; x <= 8; x++) if (x === 2 || x === 8 || y === 2 || y === 7) box[y * width + x] = 1;
  const painted = (index: number): boolean => box[index] === 1;

  it("fills the inside of an outline, up to the paint", () => {
    const rings = floodRings(painted, width, height, { x: 5, y: 5 });
    expect(rings).toEqual([[{ x: 3, y: 3 }, { x: 8, y: 3 }, { x: 8, y: 7 }, { x: 3, y: 7 }]]);
  });

  it("fills the outside around it, leaving a hole", () => {
    const rings = floodRings(painted, width, height, { x: 0, y: 0 });
    expect(rings).toHaveLength(2);
    const areas = rings.map((ring) => area2(ring) / 2).sort((a, b) => a - b);
    expect(areas).toEqual([-(7 * 6), width * height]); // the hole goes the other way round
  });

  it("empties the painted patch that was clicked, and nothing outside the canvas", () => {
    const rings = floodRings(painted, width, height, { x: 2, y: 2 });
    expect(rings).toHaveLength(2); // the outline of the box and of its inside
    expect(floodRings(painted, width, height, { x: -1, y: 3 })).toEqual([]);
  });

  it("traces a diagonal touch without losing an edge", () => {
    const patch = Uint8Array.of(1, 0, 0, 1); // 2x2, two pixels touching at a corner
    const rings = trace(patch, 2, 2);
    expect(rings.reduce((total, ring) => total + ring.length, 0)).toBe(8);
    expect(rings.reduce((total, ring) => total + area2(ring) / 2, 0)).toBe(2);
  });

  it("straightens the stairs of a pixel outline", () => {
    const stairs = Array.from({ length: 20 }, (_, i) => [{ x: i, y: i }, { x: i + 1, y: i }]).flat();
    const ring = [...stairs, { x: 20, y: 20 }, { x: 0, y: 20 }];
    expect(simplify(ring, 1).length).toBeLessThan(6);
  });
});

describe("shapes", () => {
  it("makes a rectangle, an ellipse inside its box, and a square with Shift", () => {
    expect(rectangle({ x: 1, y: 2 }, { x: 5, y: 8 })).toHaveLength(4);
    const round = ellipse({ x: 0, y: 0 }, { x: 100, y: 50 });
    expect(round.length).toBeGreaterThanOrEqual(16);
    expect(Math.max(...round.map((p) => p.x))).toBeCloseTo(100);
    expect(Math.min(...round.map((p) => p.y))).toBeGreaterThanOrEqual(0);
    expect(squared({ x: 10, y: 10 }, { x: 40, y: 0 })).toEqual({ x: 40, y: -20 });
  });
});

describe("a picture shrunk to fit a box", () => {
  it("keeps its shape, and is never enlarged", () => {
    const box = { width: 1024, height: 1024 };
    expect(fitInside({ width: 4000, height: 3000 }, box)).toEqual({ width: 1024, height: 768 });
    expect(fitInside({ width: 3000, height: 4000 }, box)).toEqual({ width: 768, height: 1024 });
    expect(fitInside({ width: 2000, height: 500 }, { width: 800, height: 100 })).toEqual({ width: 400, height: 100 });
    expect(fitInside({ width: 640, height: 480 }, box)).toEqual({ width: 640, height: 480 });
    expect(fitInside({ width: 5000, height: 2 }, box)).toEqual({ width: 1024, height: 1 });
  });
});

describe("viewport", () => {
  const frame = { width: 400, height: 300 };

  it("keeps the place under the pointer where it is while zooming", () => {
    const anchor = { x: 100, y: 60 };
    const view = zoomAt(FIT, 2, anchor, frame);
    expect((anchor.x - view.x) / view.scale).toBeCloseTo(100);
    expect((anchor.y - view.y) / view.scale).toBeCloseTo(60);
  });

  it("never zooms out past the whole picture, nor in past the limit", () => {
    expect(zoomAt(FIT, 0.2, { x: 0, y: 0 }, frame)).toEqual(FIT);
    expect(zoomAt(FIT, 100, { x: 0, y: 0 }, frame).scale).toBe(8);
  });

  it("does not let the picture leave the frame", () => {
    const zoomed = zoomAt(FIT, 2, { x: 200, y: 150 }, frame);
    const moved = panBy(zoomed, 10_000, -10_000, frame);
    expect(moved.x).toBe(0);
    expect(moved.y).toBe(frame.height * (1 - moved.scale));
  });
});

describe("config", () => {
  const base = { version: 1, mode: "mask", width: 640, height: 480, image: { mimeType: "image/png", data: "AA==" }, saveTool: { name: "save_mask" } };

  const picture = { version: 1, mode: "picture", maxWidth: 1024, maxHeight: 768, saveTool: { name: "save_picture" } };

  it("reads a picture mode config, which has fields of its own", () => {
    expect(isPictureConfig(picture)).toBe(true);
    expect(isPictureConfig(base)).toBe(false);
    expect(isPictureConfig("picture")).toBe(false);
    expect(parsePictureConfig(picture)).toEqual({
      version: 1, mode: "picture", maxWidth: 1024, maxHeight: 768, saveTool: { name: "save_picture", arguments: {} },
      pictureArgument: "picture", labels: {},
    });
    const full = parsePictureConfig({
      ...picture, saveUrl: "https://my.example/pictures/p1", pictureArgument: "photo", image: base.image,
      imageTool: { name: "given_picture" }, labels: { hint: "Give a photo.", saved: "Got it." },
    });
    expect(full).toMatchObject({
      saveUrl: "https://my.example/pictures/p1", pictureArgument: "photo", image: base.image,
      imageTool: { name: "given_picture", arguments: {} }, labels: { hint: "Give a photo.", saved: "Got it." },
    });
    expect(parsePictureConfig({ ...picture, saveUrl: "http://localhost:8000/in" }).saveUrl).toBe("http://localhost:8000/in");
    // What is only for drawing is not read, right or wrong.
    expect(parsePictureConfig({ ...picture, width: 0, tools: ["spray"], regions: { max: 9 } })).not.toHaveProperty("tools");
  });

  it.each([
    [{ ...picture, version: 2 }, /version/],
    [{ ...picture, mode: "mask" }, /mode/],
    [{ ...picture, maxWidth: undefined, width: 1024 }, /maxWidth/],
    [{ ...picture, maxHeight: 0 }, /maxHeight/],
    [{ ...picture, saveTool: undefined }, /saveTool/],
    [{ ...picture, saveUrl: "ftp://files.example/in" }, /saveUrl/],
    [{ ...picture, saveUrl: "/pictures" }, /saveUrl/],
    [{ ...picture, saveUrl: 3 }, /saveUrl/],
    [{ ...picture, pictureArgument: "" }, /pictureArgument/],
    [{ ...picture, image: "AA==" }, /image/],
    [{ ...picture, labels: { hint: 3 } }, /labels\.hint/],
  ])("refuses a picture mode config it cannot use: %#", (value, pattern) => {
    expect(() => parsePictureConfig(value)).toThrow(ConfigError);
    expect(() => parsePictureConfig(value)).toThrow(pattern);
  });

  it("fills in what a server may leave out", () => {
    const config = parseConfig(base);
    expect(config.strokesArgument).toBe("strokes");
    expect(config.saveTool.arguments).toEqual({});
    expect(config.tools).toEqual(["brush", "eraser", "rect", "ellipse", "lasso", "fill", "move"]);
    expect(config.brush).toEqual({ size: 53, min: 8, max: 213 });
    expect(config.regions).toBeUndefined();
    expect(config.strokesResource).toBeUndefined();
    expect(parseConfig({ ...base, strokesResource: "my://strokes/a1" }).strokesResource).toBe("my://strokes/a1");
    const sketch = parseConfig({ ...base, mode: "sketch", image: undefined });
    expect(sketch.tools).not.toContain("lasso");
    expect(sketch.brush).toEqual({ size: 4, min: 2, max: 40 });
  });

  it("takes the tools, the brush and the regions a server picks", () => {
    const config = parseConfig({ ...base, tools: ["lasso", "brush"], brush: { size: 30 }, regions: { names: ["hair", "coat"] } });
    expect(config.tools).toEqual(["lasso", "brush"]);
    expect(config.brush.size).toBe(30);
    expect(config.regions).toEqual({ max: 5, names: ["hair", "coat"] });
    expect(parseConfig({ ...base, regions: {} }).regions).toEqual({ max: 5, names: [] });
    // One number alone is enough: the rest follows it.
    expect(parseConfig({ ...base, brush: { max: 5 } }).brush).toEqual({ size: 5, min: 5, max: 5 });
    expect(parseConfig({ ...base, brush: { min: 400 } }).brush).toEqual({ size: 400, min: 400, max: 400 });
    expect(parseConfig({ ...base, brush: { size: 300 } }).brush).toEqual({ size: 300, min: 8, max: 300 });
  });

  it.each([
    [{ ...base, version: 2 }, /version/],
    [{ ...base, mode: "paint" }, /mode/],
    [{ ...base, width: 0 }, /width/],
    [{ ...base, saveTool: {} }, /saveTool\.name/],
    [{ ...base, image: undefined }, /image or imageTool/],
    [{ ...base, strokesResource: 3 }, /strokesResource/],
    [{ ...base, tools: ["brush", "spray"] }, /spray/],
    [{ ...base, tools: ["move"] }, /one that draws/],
    [{ ...base, brush: { size: 500, max: 100 } }, /min <= size <= max/],
    [{ ...base, brush: { min: 50, max: 20 } }, /min <= size <= max/],
    [{ ...base, regions: { max: 9 } }, /regions\.max/],
    [{ ...base, regions: { names: ["a", "a"] } }, /differ/],
    [{ ...base, mode: "sketch", regions: {} }, /for a mask/],
  ])("refuses what it cannot use: %#", (value, pattern) => {
    expect(() => parseConfig(value)).toThrow(ConfigError);
    expect(() => parseConfig(value)).toThrow(pattern);
  });

  it("finds the config in _meta, in structured content, then in JSON text", () => {
    expect(findConfig({ _meta: { "mcp-canvas": 1 }, structuredContent: { "mcp-canvas": 2 } })).toBe(1);
    expect(findConfig({ structuredContent: { "mcp-canvas": 2 } })).toBe(2);
    expect(findConfig({ content: [{ type: "text", text: "not json" }, { type: "text", text: '{"mcp-canvas":3}' }] })).toBe(3);
    expect(findConfig({ content: [{ type: "text", text: "{}" }] })).toBeUndefined();
  });
});
