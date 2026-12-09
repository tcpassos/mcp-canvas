import { floodRings } from "../core/fill.js";
import type { Point } from "../core/geometry.js";
import type { Modifiers, PointerPlace, Tool, ToolContext } from "./tool.js";

/**
 * The bucket: fills the unpainted patch that was clicked, up to the paint around it.
 * With Alt or the right button it empties the painted patch that was clicked.
 */
export class FillTool implements Tool {
  readonly cursor = "cross";
  readonly erases = false;
  private at: Point | null = null;
  private erase = false;

  down(place: PointerPlace, held: Modifiers): void {
    this.at = place.canvas;
    this.erase = held.erase;
  }

  move(): void {}

  /** Fills on release, so a touch that turns into a pinch fills nothing. */
  up(context: ToolContext, cancelled: boolean): void {
    const at = this.at;
    this.at = null;
    if (!at || cancelled) return;
    const { width, height } = context.bounds;
    const painted = context.painted();
    const x = Math.floor(at.x);
    const y = Math.floor(at.y);
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    if (painted(y * width + x) !== this.erase) return; // nothing to fill, or nothing to empty
    const rings = floodRings(painted, width, height, at);
    if (rings.length) context.commit({ kind: "area", erase: this.erase, rings });
  }
}
