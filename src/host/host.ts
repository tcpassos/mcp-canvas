import type { Size } from "../core/geometry.js";
import type { Look } from "./look.js";

export type DisplayMode = "inline" | "fullscreen" | "pip";

/** A content block of a tool result, as far as the canvas reads it. */
export interface ContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
}

export interface ToolResult {
  readonly content?: readonly ContentBlock[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
  readonly _meta?: Readonly<Record<string, unknown>>;
}

export interface HostInfo {
  readonly displayMode: DisplayMode;
  readonly availableDisplayModes: readonly DisplayMode[];
  /** How the host looks, when it says: its theme and its colours. */
  readonly look?: Look;
}

/**
 * The program that shows the canvas, seen from the canvas. The editor only knows this
 * interface: `McpAppHost` speaks MCP Apps to a chat program, and a page of your own
 * can implement it to use the editor without one.
 */
export interface Host {
  /** Starts the conversation with the host. */
  connect(): Promise<HostInfo>;
  /** The result of the tool that opened the page. */
  onToolResult(listener: (result: ToolResult) => void): void;
  onDisplayMode(listener: (mode: DisplayMode) => void): void;
  /** A change to how the host looks: only what changed. A host that never changes can leave it out. */
  onLook?(listener: (change: Look) => void): void;
  /** Calls a tool of the server that owns the page. */
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<ToolResult>;
  /**
   * The text of a resource of the server that owns the page, or `undefined` where the
   * host does not let a page read one. A host that never can may leave it out.
   */
  readResource?(uri: string): Promise<string | undefined>;
  /** Asks for another display mode. Answers with the mode the host set. */
  requestDisplayMode(mode: DisplayMode): Promise<DisplayMode>;
  /** Tells the host how large the page's content is, so it can size the frame. */
  notifySize(size: Size): void;
}

/** What went wrong, in words to show the user. */
export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The chat program answered the page's save with an error instead of the tool's result. */
export class NotSent extends Error {}

/**
 * What the page says when the chat program did not pass a save on (some do not let a
 * page call tools at all): plainly, that nothing was kept and what the chat said.
 */
export function notSentText(error: NotSent): string {
  const why = error.message ? ` It said: ${error.message.slice(0, 200)}` : "";
  return `The chat did not pass the save on, so nothing is kept.${why} Tell the chat in words what to change instead.`;
}

/** What a tool answered: its structured content, or its first JSON text block. */
export function payload(result: ToolResult): Record<string, unknown> {
  if (result.isError) {
    const block = result.content?.find((c) => c.type === "text");
    throw new Error(block?.text ?? "the tool failed");
  }
  if (result.structuredContent) return { ...result.structuredContent };
  for (const block of result.content ?? []) {
    if (block.type !== "text" || block.text === undefined) continue;
    try {
      const parsed: unknown = JSON.parse(block.text);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* not JSON */
    }
  }
  return {};
}
