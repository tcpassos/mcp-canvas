import { distance, type Point } from "../core/geometry.js";
import type { PointerPlace, Tool, ToolContext } from "./tool.js";

/** The brush and the eraser: both leave a stroke, one of them marked `erase`. */
export class StrokeTool implements Tool {
  readonly ring: "paint" | "erase";
  private size = 0;
  private points: Point[] = [];
  private last: Point | null = null;

  constructor(
    readonly id: string,
    private readonly erase: boolean,
  ) {
    this.ring = erase ? "erase" : "paint";
  }

  down(place: PointerPlace, context: ToolContext): void {
    this.size = context.brushSize(this.erase);
    this.last = place.canvas;
    this.points = [place.canvas];
    context.segment(place.canvas, place.canvas, this.size, this.erase);
  }

  move(place: PointerPlace, context: ToolContext): void {
    if (!this.last) return;
    context.segment(this.last, place.canvas, this.size, this.erase);
    this.last = place.canvas;
    // Keep a point only when the brush has moved a fair part of its width.
    const kept = this.points[this.points.length - 1];
    if (kept && distance(kept, place.canvas) >= Math.max(4, this.size / 4)) this.points.push(place.canvas);
  }

  up(context: ToolContext, cancelled: boolean): void {
    const last = this.last;
    this.last = null;
    if (!last || cancelled) return;
    const kept = this.points[this.points.length - 1];
    if (!kept || kept.x !== last.x || kept.y !== last.y) this.points.push(last);
    context.commit({ size: this.size, erase: this.erase, points: this.points });
  }
}
