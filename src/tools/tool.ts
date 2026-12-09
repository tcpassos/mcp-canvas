import type { Point, Size } from "../core/geometry.js";
import type { Mark } from "../core/mark.js";

/** What a tool may do to the editor while the user works with it. */
export interface ToolContext {
  /** The canvas in pixels. */
  readonly bounds: Size;
  /** Shapes are drawn as outlines (a sketch) rather than filled (a mask). */
  readonly outlines: boolean;
  /** Width of a new stroke in canvas pixels: the brush and the eraser each keep their own. */
  brushSize(of: SizedTool): number;
  /** Shows a mark in progress; `null` takes it away. */
  draft(mark: Mark | null): void;
  /** Adds a finished mark to the document. */
  commit(mark: Mark): void;
  /** Whether the pixel at `index` (row by row) of the layer being worked on is painted. */
  painted(): (index: number) => boolean;
  /** Moves the picture in its frame by this many frame pixels. */
  pan(dx: number, dy: number): void;
}

/** The tools that have a size of their own. */
export type SizedTool = "brush" | "eraser";

/** Where a pointer is: on the canvas (canvas pixels) and in the frame (frame pixels). */
export interface PointerPlace {
  readonly canvas: Point;
  readonly frame: Point;
}

/** What the user holds while drawing. */
export interface Modifiers {
  /** Alt or the right button: take paint away instead of adding it. */
  readonly erase: boolean;
  /** Shift: a straight line, a square, a circle. */
  readonly straight: boolean;
}

/**
 * Something the pointer does on the canvas. A new tool is a class with these methods
 * and an entry in the toolbox; nothing else in the editor changes.
 */
export interface Tool {
  /** `ring`: the brush at its size. `cross`: a crosshair. `grab`: a hand. */
  readonly cursor: "ring" | "cross" | "grab";
  /** Whether it always takes paint away (the ring is sized for that). */
  readonly erases: boolean;
  down(place: PointerPlace, held: Modifiers, context: ToolContext): void;
  move(place: PointerPlace, held: Modifiers, context: ToolContext): void;
  /** `cancelled`: the gesture turned into something else; leave nothing behind. */
  up(context: ToolContext, cancelled: boolean): void;
}
