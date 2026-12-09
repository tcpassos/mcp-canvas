import type { ToolId } from "../core/config.js";
import { FillTool } from "./fillTool.js";
import { LassoTool } from "./lassoTool.js";
import { PanTool } from "./panTool.js";
import { ShapeTool } from "./shapeTool.js";
import { StrokeTool } from "./strokeTool.js";
import type { SizedTool, Tool } from "./tool.js";

/** A tool with what its button needs. */
export interface ToolEntry {
  readonly id: ToolId;
  readonly tool: Tool;
  readonly label: string;
  /** The key that selects it. */
  readonly key: string;
  /** Whose size it draws at, when it has one: its own, or the brush's for an outlined shape. */
  readonly size: SizedTool | null;
}

/** Every tool the canvas has. A config picks among them by id. */
export function toolbox(mode: "mask" | "sketch"): Record<ToolId, ToolEntry> {
  const entry = (id: ToolId, tool: Tool, label: string, key: string, size: SizedTool | null = null): ToolEntry =>
    ({ id, tool, label, key, size });
  const outlines = mode === "sketch";
  return {
    brush: entry("brush", new StrokeTool(false), outlines ? "Pen" : "Brush", "b", "brush"),
    eraser: entry("eraser", new StrokeTool(true), "Eraser", "e", "eraser"),
    rect: entry("rect", new ShapeTool("rect"), "Rectangle", "r", outlines ? "brush" : null),
    ellipse: entry("ellipse", new ShapeTool("ellipse"), "Ellipse", "o", outlines ? "brush" : null),
    lasso: entry("lasso", new LassoTool(), "Lasso", "l"),
    fill: entry("fill", new FillTool(), "Fill", "g"),
    move: entry("move", new PanTool(), "Move", "m"),
  };
}
