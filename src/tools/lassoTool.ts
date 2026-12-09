import { area2 } from "../core/fill.js";
import { distance, type Point } from "../core/geometry.js";
import type { Area } from "../core/mark.js";
import { within } from "../core/shapes.js";
import type { Modifiers, PointerPlace, Tool, ToolContext } from "./tool.js";

/** Goes around an area by hand; what is inside the line is filled. */
export class LassoTool implements Tool {
  readonly cursor = "cross";
  readonly erases = false;
  private points: Point[] = [];
  private erase = false;
  private drawing = false;

  down(place: PointerPlace, held: Modifiers, context: ToolContext): void {
    this.points = [within(place.canvas, context.bounds)];
    this.erase = held.erase;
    this.drawing = true;
  }

  move(place: PointerPlace, _held: Modifiers, context: ToolContext): void {
    if (!this.drawing) return;
    const point = within(place.canvas, context.bounds);
    const kept = this.points[this.points.length - 1];
    if (kept && distance(kept, point) < 3) return;
    this.points.push(point);
    context.draft(this.area());
  }

  up(context: ToolContext, cancelled: boolean): void {
    const area = this.area();
    const drawing = this.drawing;
    this.drawing = false;
    context.draft(null);
    // A scribble that goes around nothing is not an area.
    if (drawing && area && !cancelled && Math.abs(area2(this.points)) >= 16) context.commit(area);
  }

  private area(): Area | null {
    return this.points.length < 3 ? null : { kind: "area", erase: this.erase, rings: [this.points] };
  }
}
