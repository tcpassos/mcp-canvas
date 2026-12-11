/**
 * mcp-canvas for a Node MCP server: the page, the config it reads, and the strokes it
 * sends back turned into images. In picture mode it sends back the file of the
 * picture the user gave, as it is. No dependencies.
 */
import { readFileSync } from "node:fs";

export {
  CONFIG_KEY, type CanvasConfigMessage, ConfigError, type InlineImage, type Labels,
  type PictureConfigMessage, REGIONS_MAX, TOOL_IDS, type ToolId,
} from "../core/config.js";
export type { Size } from "../core/geometry.js";
export { canvasConfig, type CanvasConfigOptions, type PictureConfigOptions, toolResult } from "./config.js";
export { encodePng } from "./png.js";
export {
  CANVAS_MAX_SIDE, canvasSize, type DrawOptions, drawMask, drawRegions, drawSketch, type GrayImage, StrokeError,
  STROKES_MAX_CHARS,
} from "./strokes.js";

/** The MIME type an MCP App resource is served with. */
export const RESOURCE_MIME = "text/html;profile=mcp-app";

/** The canvas page, one self-contained HTML file, to serve as a `ui://` resource. */
export function page(): string {
  return readFileSync(new URL("../../index.html", import.meta.url), "utf8");
}
