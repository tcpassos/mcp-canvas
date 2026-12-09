import { clamp, distance, type Point, type Size } from "../core/geometry.js";
import type { Stroke } from "../core/mark.js";
import type { Modifiers, PointerPlace, Tool, ToolContext } from "./tool.js";

/** How much of the way to the pointer the brush goes at each move: steadies a shaky hand. */
const FOLLOW = 0.6;

/** The brush and the eraser: both leave a stroke, one of them marked `erase`. */
export class StrokeTool implements Tool {
  readonly cursor = "ring";
  private size = 0;
  private erase = false;
  private points: Point[] = [];
  private tip: Point | null = null;
  private pointer: Point | null = null;
  private straight = false;
  private bounds: Size = { width: 0, height: 0 };

  constructor(readonly erases: boolean) {}

  down(place: PointerPlace, held: Modifiers, context: ToolContext): void {
    this.erase = this.erases || held.erase;
    // Alt with the brush erases at the brush's size: the ring does not jump mid-gesture.
    this.size = context.brushSize(this.erases ? "eraser" : "brush");
    this.bounds = context.bounds;
    this.tip = this.pointer = this.reach(place.canvas);
    this.points = [this.tip];
    this.straight = held.straight;
    context.draft(this.stroke());
  }

  move(place: PointerPlace, held: Modifiers, context: ToolContext): void {
    if (!this.tip) return;
    const pointer = this.pointer = this.reach(place.canvas);
    this.straight = held.straight;
    if (!this.straight) {
      this.tip = {
        x: this.tip.x + (pointer.x - this.tip.x) * FOLLOW,
        y: this.tip.y + (pointer.y - this.tip.y) * FOLLOW,
      };
      // Keep a point only when the brush has moved a fair part of its width.
      const kept = this.points[this.points.length - 1];
      if (kept && distance(kept, this.tip) >= Math.max(3, this.size / 4)) this.points.push(this.tip);
    }
    context.draft(this.stroke());
  }

  up(context: ToolContext, cancelled: boolean): void {
    const drawn = this.tip !== null;
    const stroke = this.stroke();
    this.tip = this.pointer = null;
    context.draft(null);
    if (drawn && !cancelled) context.commit(stroke);
  }

  /**
   * The pointer is followed off the canvas only as far as the brush still touches it:
   * further out it paints nothing, and a server refuses a stroke that strays.
   */
  private reach(point: Point): Point {
    const beyond = this.size / 2;
    return {
      x: clamp(point.x, -beyond, this.bounds.width + beyond),
      y: clamp(point.y, -beyond, this.bounds.height + beyond),
    };
  }

  /** What is drawn so far, ending where the pointer is. With Shift: one straight line. */
  private stroke(): Stroke {
    const first = this.points[0] as Point;
    const end = this.pointer ?? first;
    const points = this.straight ? [first] : [...this.points];
    const kept = points[points.length - 1] as Point;
    if (kept.x !== end.x || kept.y !== end.y) points.push(end);
    return { kind: "stroke", size: this.size, erase: this.erase, points };
  }
}
