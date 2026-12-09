import type { Point } from "../core/geometry.js";
import type { Stroke } from "../core/stroke.js";

/** Draws strokes on the paint canvas. An eraser stroke takes paint away. */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly color: string,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("this browser has no 2D canvas");
    this.ctx = ctx;
  }

  /** One piece of a stroke, from `from` to `to`. The same point twice is a dot. */
  segment(from: Point, to: Point, size: number, erase: boolean): void {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    ctx.strokeStyle = ctx.fillStyle = this.color;
    ctx.lineWidth = size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (from.x === to.x && from.y === to.y) {
      ctx.arc(to.x, to.y, size / 2, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
  }

  /** Everything again, in order: what undo, redo and clear need. */
  redraw(strokes: readonly Stroke[]): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const stroke of strokes) {
      stroke.points.forEach((point, index) => {
        this.segment(stroke.points[Math.max(0, index - 1)] ?? point, point, stroke.size, stroke.erase);
      });
    }
  }
}
