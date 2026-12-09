import type { Point } from "../core/geometry.js";

/** What a tool may do to the editor while the user works with it. */
export interface ToolContext {
  /** Brush width for a new stroke, in canvas pixels. */
  brushSize(erase: boolean): number;
  /** Draws one piece of the stroke in progress. */
  segment(from: Point, to: Point, size: number, erase: boolean): void;
  /** Adds a finished stroke to the document. */
  commit(stroke: { size: number; erase: boolean; points: Point[] }): void;
  /** Moves the picture in its frame by this many frame pixels. */
  pan(dx: number, dy: number): void;
}

/** Where a pointer is: on the canvas (canvas pixels) and in the frame (frame pixels). */
export interface PointerPlace {
  readonly canvas: Point;
  readonly frame: Point;
}

/**
 * Something the pointer does on the canvas. A new tool is a class with these methods
 * and a button; nothing else in the editor changes.
 */
export interface Tool {
  readonly id: string;
  /** Whether the brush ring is shown for this tool, and for which kind of stroke. */
  readonly ring: "paint" | "erase" | "none";
  down(place: PointerPlace, context: ToolContext): void;
  move(place: PointerPlace, context: ToolContext): void;
  /** `cancelled`: the gesture turned into something else; leave nothing behind. */
  up(context: ToolContext, cancelled: boolean): void;
}
