import type { CanvasConfig } from "../core/config.js";

const PREFIX = "mcp-canvas:draft:";
const INDEX = "mcp-canvas:drafts";
/** How many sheets have their drawing kept. The oldest goes first. */
const KEPT = 20;

/** What `Drafts` needs of `localStorage`, so a test can hand it another. */
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * The name a sheet's drawing is kept under: what the server gave to tell this sheet
 * from another, which is the arguments of its save tool. A config with none has no
 * name, and its drawing is not kept: it could come back on a different sheet.
 */
export function draftKey(config: CanvasConfig): string | undefined {
  const given = config.saveTool.arguments;
  const names = Object.keys(given).sort();
  if (!names.length) return undefined;
  const sheet = names.map((name) => [name, given[name]]);
  return JSON.stringify([config.mode, config.width, config.height, config.saveTool.name, sheet]);
}

/**
 * What is drawn on each sheet, kept in the browser so it is still there when the chat
 * program shows the page again: it starts the page anew whenever the user comes back
 * to the conversation. A chat program may deny a page its storage; then nothing is
 * kept, and nothing fails.
 */
export class Drafts {
  private readonly store: Store | undefined;

  constructor(store?: Store) {
    this.store = store ?? own();
  }

  read(key: string): string | undefined {
    try {
      return this.store?.getItem(PREFIX + key) ?? undefined;
    } catch {
      return undefined;
    }
  }

  /** Keeps `marks` for the sheet; empty text forgets it. */
  write(key: string, marks: string): void {
    const { store } = this;
    if (!store) return;
    try {
      const known = this.known().filter((other) => other !== key);
      if (marks) {
        store.setItem(PREFIX + key, marks);
        known.push(key);
      } else {
        store.removeItem(PREFIX + key);
      }
      for (const old of known.splice(0, Math.max(0, known.length - KEPT))) store.removeItem(PREFIX + old);
      store.setItem(INDEX, JSON.stringify(known));
    } catch {
      // Full, or taken away since the page opened: the drawing is only on screen.
    }
  }

  private known(): string[] {
    try {
      const list: unknown = JSON.parse(this.store?.getItem(INDEX) ?? "[]");
      return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  }
}

function own(): Store | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined; // a sandboxed frame without storage throws on the very access
  }
}
