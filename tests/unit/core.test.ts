import { describe, expect, it } from "vitest";
import { ConfigError, findConfig, parseConfig } from "../../src/core/config.js";
import { CanvasDocument } from "../../src/core/document.js";
import { decodeStrokes, encodeStrokes, type Stroke } from "../../src/core/stroke.js";
import { FIT, panBy, zoomAt } from "../../src/core/viewport.js";

const stroke = (size: number, erase = false): Stroke => ({ size, erase, points: [{ x: 1, y: 2 }, { x: 30.4, y: 40.6 }] });

describe("strokes as text", () => {
  it("writes size, eraser mark and whole pixels", () => {
    expect(encodeStrokes([stroke(12), stroke(40, true)])).toBe("12:1,2 30,41;40e:1,2 30,41");
  });
  it("reads back what it wrote", () => {
    const text = "12:1,2 30,41;40e:5,6";
    expect(encodeStrokes(decodeStrokes(text))).toBe(text);
  });
  it("refuses what is not a stroke", () => {
    expect(() => decodeStrokes("12:1,2;nonsense")).toThrow();
  });
});

describe("the document", () => {
  it("undoes and redoes one stroke at a time", () => {
    const doc = new CanvasDocument();
    doc.add(stroke(1));
    doc.add(stroke(2));
    expect(doc.undo()).toBe(true);
    expect(doc.strokes.map((s) => s.size)).toEqual([1]);
    expect(doc.redo()).toBe(true);
    expect(doc.strokes.map((s) => s.size)).toEqual([1, 2]);
  });
  it("brings back what clear took away", () => {
    const doc = new CanvasDocument();
    doc.add(stroke(1));
    doc.clear();
    expect(doc.isEmpty).toBe(true);
    doc.undo();
    expect(doc.strokes).toHaveLength(1);
  });
  it("forgets the redo once something new is drawn", () => {
    const doc = new CanvasDocument();
    doc.add(stroke(1));
    doc.undo();
    doc.add(stroke(3));
    expect(doc.canRedo).toBe(false);
  });
  it("tells its listeners", () => {
    const doc = new CanvasDocument();
    let calls = 0;
    const stop = doc.subscribe(() => calls++);
    doc.add(stroke(1));
    doc.undo();
    stop();
    doc.redo();
    expect(calls).toBe(2);
  });
});

describe("the config", () => {
  const base = { version: 1, mode: "sketch", width: 640, height: 480, saveTool: { name: "save" } };
  it("fills what was left out", () => {
    const config = parseConfig(base);
    expect(config.strokesArgument).toBe("strokes");
    expect(config.saveTool.arguments).toEqual({});
  });
  it("wants a picture for a mask", () => {
    expect(() => parseConfig({ ...base, mode: "mask" })).toThrow(ConfigError);
    expect(parseConfig({ ...base, mode: "mask", imageTool: { name: "img" } }).imageTool?.name).toBe("img");
  });
  it("names what is wrong", () => {
    expect(() => parseConfig({ ...base, width: 0 })).toThrow(/width/);
    expect(() => parseConfig({ ...base, version: 2 })).toThrow(/version/);
    expect(() => parseConfig({ ...base, saveTool: {} })).toThrow(/saveTool/);
  });
  it("is found in _meta first, then structured content, then JSON text", () => {
    const text = { type: "text", text: JSON.stringify({ "mcp-canvas": { from: "text" } }) };
    expect(findConfig({ content: [text], _meta: { "mcp-canvas": { from: "meta" } } })).toEqual({ from: "meta" });
    expect(findConfig({ content: [text], structuredContent: { "mcp-canvas": { from: "structured" } } }))
      .toEqual({ from: "structured" });
    expect(findConfig({ content: [{ type: "text", text: "not json" }, text] })).toEqual({ from: "text" });
    expect(findConfig({ content: [] })).toBeUndefined();
  });
});

describe("the view", () => {
  const frame = { width: 400, height: 300 };
  it("keeps the place under the pointer still while zooming", () => {
    const anchor = { x: 100, y: 60 };
    const view = zoomAt(FIT, 2, anchor, frame);
    expect(view.scale).toBe(2);
    // The canvas point that was under the anchor is under it still.
    expect((anchor.x - view.x) / view.scale).toBeCloseTo(anchor.x);
    expect((anchor.y - view.y) / view.scale).toBeCloseTo(anchor.y);
  });
  it("never shows an empty band, and never zooms out past the whole picture", () => {
    const zoomed = zoomAt(FIT, 2, { x: 0, y: 0 }, frame);
    expect(panBy(zoomed, 500, 500, frame)).toMatchObject({ x: 0, y: 0 });
    expect(panBy(zoomed, -5000, -5000, frame)).toMatchObject({ x: -400, y: -300 });
    expect(zoomAt(zoomed, 0.01, { x: 10, y: 10 }, frame)).toEqual(FIT);
  });
});
