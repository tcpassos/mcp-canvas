/**
 * A small MCP server in TypeScript that uses mcp-canvas, to try the page in a chat
 * program and to copy from. It takes drawings and marks areas of a grey test card;
 * what the user makes is saved as PNG files in a folder.
 *
 *     npm install && npm run build
 *     node examples/server.ts ./out          # stdio (Node 22.18 or newer runs .ts)
 *
 * Tools for the assistant: `mark_area`, `sketch`. The page's own tools (`canvas_image`,
 * `save_mask`, `save_sketch`) are marked `visibility: ["app"]`, which a chat program
 * that follows MCP Apps keeps away from the language model.
 *
 * In a project of your own, import from "mcp-canvas" instead of the build folder.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  canvasConfig, drawMask, drawSketch, encodePng, page, RESOURCE_MIME, StrokeError, toolResult,
} from "../dist/lib/server/index.js";

const FOLDER = resolve(process.argv[2] ?? ".");
mkdirSync(FOLDER, { recursive: true });
const URI = "ui://mcp-canvas/canvas";
const OPENS_PAGE = { ui: { resourceUri: URI }, "ui/resourceUri": URI };
const PAGE_ONLY = { ui: { visibility: ["app"] } };
const CARD = { width: 640, height: 480 };
const SHEET = { width: 768, height: 768 };

/** The picture to mark: a plain grey card. A real server would load one of its images. */
function card(): Uint8Array {
  return encodePng({ ...CARD, data: new Uint8Array(CARD.width * CARD.height).fill(128) });
}

const text = (value: string) => ({ type: "text" as const, text: value });
const failed = (error: unknown) => text(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));

const server = new McpServer({ name: "mcp-canvas-example", version: "0.1.0" });

server.registerResource("canvas", URI, { title: "Canvas", mimeType: RESOURCE_MIME }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: RESOURCE_MIME, text: page() }],
}));

server.registerTool("mark_area", {
  description: "Show the test card with a brush, for the user to paint an area of it. The mask is saved as card.mask.png.",
  _meta: OPENS_PAGE,
}, async () => {
  const config = canvasConfig({
    mode: "mask", ...CARD, image: card(), imageMime: "image/png",
    imageTool: "canvas_image", saveTool: "save_mask",
  });
  const result = toolResult(config, { message: "The picture is on screen with a brush. Ask the user to paint the area." });
  return { content: [text(result.text)], _meta: result.meta };
});

server.registerTool("canvas_image", {
  description: "For the canvas page, not for the assistant: the picture to paint over.",
  _meta: PAGE_ONLY,
}, async () => ({
  content: [text("{}"), { type: "image" as const, mimeType: "image/png", data: Buffer.from(card()).toString("base64") }],
}));

server.registerTool("save_mask", {
  description: "For the canvas page, not for the assistant: store the painted area.",
  inputSchema: { strokes: z.string() },
  _meta: PAGE_ONLY,
}, async ({ strokes }) => {
  try {
    writeFileSync(join(FOLDER, "card.mask.png"), encodePng(drawMask(strokes, CARD)));
  } catch (error) {
    if (!(error instanceof StrokeError)) throw error;
    return { content: [failed(error)] };
  }
  return { content: [text(JSON.stringify({ message: "Area saved as card.mask.png. Now say in the chat what to do with it." }))] };
});

server.registerTool("sketch", {
  description: "Show a blank sheet for the user to draw on. The drawing is saved as sketch-<id>.png.",
  _meta: OPENS_PAGE,
}, async () => {
  const sketchId = randomUUID().slice(0, 8);
  const config = canvasConfig({ mode: "sketch", ...SHEET, saveTool: "save_sketch", saveArguments: { sketch_id: sketchId } });
  const result = toolResult(config, { sketch_id: sketchId, message: "A blank sheet is on screen. Ask the user to draw." });
  return { content: [text(result.text)], _meta: result.meta };
});

server.registerTool("save_sketch", {
  description: "For the canvas page, not for the assistant: store the drawing.",
  inputSchema: { sketch_id: z.string().regex(/^[a-z0-9]+$/), strokes: z.string() },
  _meta: PAGE_ONLY,
}, async ({ sketch_id, strokes }) => {
  const name = `sketch-${sketch_id}.png`;
  try {
    writeFileSync(join(FOLDER, name), encodePng(drawSketch(strokes, SHEET)));
  } catch (error) {
    if (!(error instanceof StrokeError)) throw error;
    return { content: [failed(error)] };
  }
  return { content: [text(JSON.stringify({ message: `Drawing saved as ${name}. Now say in the chat what it is.` }))] };
});

await server.connect(new StdioServerTransport());
