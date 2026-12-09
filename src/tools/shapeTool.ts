import type { Point } from "../core/geometry.js";
import type { Mark } from "../core/mark.js";
import { ellipse, rectangle, squared, within } from "../core/shapes.js";
import type { Modifiers, PointerPlace, Tool, ToolContext } from "./tool.js";

/** A rectangle or an ellipse, dragged from corner to corner. Shift keeps it square. */
export class ShapeTool implements Tool {
  readonly cursor = "cross";
  readonly erases = false;
  private from: Point | null = null;
  private mark: Mark | null = null;

  constructor(private readonly shape: "rect" | "ellipse") {}

  down(place: PointerPlace, _held: Modifiers, context: ToolContext): void {
    this.from = within(place.canvas, context.bounds);
    this.mark = null;
  }

  move(place: PointerPlace, held: Modifiers, context: ToolContext): void {
    const from = this.from;
    if (!from) return;
    const to = within(held.straight ? squared(from, place.canvas) : place.canvas, context.bounds);
    if (Math.abs(to.x - from.x) < 2 || Math.abs(to.y - from.y) < 2) {
      this.mark = null;
    } else {
      const ring = this.shape === "rect" ? rectangle(from, to) : ellipse(from, to);
      this.mark = context.outlines
        ? { kind: "stroke", size: context.brushSize("brush"), erase: held.erase, points: [...ring, ring[0] as Point] }
        : { kind: "area", erase: held.erase, rings: [ring] };
    }
    context.draft(this.mark);
  }

  up(context: ToolContext, cancelled: boolean): void {
    const mark = this.mark;
    this.from = this.mark = null;
    context.draft(null);
    if (mark && !cancelled) context.commit(mark);
  }
}
