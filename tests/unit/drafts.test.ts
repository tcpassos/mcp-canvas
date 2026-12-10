import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/core/config.js";
import { CanvasDocument } from "../../src/core/document.js";
import { draftKey, Drafts, type Store } from "../../src/ui/drafts.js";

function memory(): Store & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const sheet = (id: string | undefined, extra: object = {}) => parseConfig({
  version: 1, mode: "sketch", width: 640, height: 480,
  saveTool: { name: "save_sketch", ...(id === undefined ? {} : { arguments: { sketch_id: id } }) }, ...extra,
});

describe("draftKey", () => {
  it("tells one sheet from another by the save tool's arguments", () => {
    expect(draftKey(sheet("a"))).toBe(draftKey(sheet("a")));
    expect(draftKey(sheet("a"))).not.toBe(draftKey(sheet("b")));
    expect(draftKey(sheet("a"))).not.toBe(draftKey(sheet("a", { width: 320 })));
  });

  it("has no name for a sheet the server did not tell apart", () => {
    expect(draftKey(sheet(undefined))).toBeUndefined();
  });
});

describe("Drafts", () => {
  it("keeps, replaces and forgets what is drawn on a sheet", () => {
    const drafts = new Drafts(memory());
    expect(drafts.read("a")).toBeUndefined();
    drafts.write("a", "4:1,1 2,2");
    drafts.write("a", "4:1,1 3,3");
    expect(drafts.read("a")).toBe("4:1,1 3,3");
    drafts.write("a", "");
    expect(drafts.read("a")).toBeUndefined();
  });

  it("lets the oldest sheets go", () => {
    const store = memory();
    const drafts = new Drafts(store);
    for (let i = 0; i < 25; i++) drafts.write(`s${i}`, "4:1,1 2,2");
    expect(drafts.read("s0")).toBeUndefined();
    expect(drafts.read("s24")).toBe("4:1,1 2,2");
    expect(store.items.size).toBe(21); // twenty sheets and the list of them
  });

  it("does nothing, and does not fail, when the storage refuses", () => {
    const refuse = (): never => { throw new Error("denied"); };
    const drafts = new Drafts({ getItem: refuse, setItem: refuse, removeItem: refuse });
    drafts.write("a", "4:1,1 2,2");
    expect(drafts.read("a")).toBeUndefined();
  });
});

describe("CanvasDocument.restore", () => {
  it("opens with marks and nothing to undo", () => {
    const document = new CanvasDocument();
    document.restore([{ name: "", color: 0, marks: [{ kind: "invert" }] }]);
    expect(document.isEmpty).toBe(false);
    expect(document.canUndo).toBe(false);
  });
});
