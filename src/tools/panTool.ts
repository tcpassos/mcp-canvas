import type { Point } from "../core/geometry.js";
import type { PointerPlace, Tool, ToolContext } from "./tool.js";

/** Drags the picture around in its frame, once it is zoomed in. */
export class PanTool implements Tool {
  readonly id = "move";
  readonly ring = "none";
  private last: Point | null = null;

  down(place: PointerPlace): void {
    this.last = place.frame;
  }

  move(place: PointerPlace, context: ToolContext): void {
    if (!this.last) return;
    context.pan(place.frame.x - this.last.x, place.frame.y - this.last.y);
    this.last = place.frame;
  }

  up(): void {
    this.last = null;
  }
}
