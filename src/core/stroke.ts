import type { Point } from "./geometry.js";

/** One movement of the brush: its width, whether it erases, and where it went. */
export interface Stroke {
  /** Brush width in canvas pixels. */
  readonly size: number;
  readonly erase: boolean;
  readonly points: readonly Point[];
}

/**
 * Strokes as text, the form a server receives them in:
 * `size:x,y x,y ...` per stroke, an `e` after the size for an eraser stroke,
 * strokes joined by `;` in the order they were drawn. Coordinates are whole canvas
 * pixels. Text rather than a picture keeps the message short enough for a chat
 * program to show when it asks the user to confirm it.
 */
export function encodeStrokes(strokes: readonly Stroke[]): string {
  return strokes
    .map((stroke) => {
      const points = stroke.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" ");
      return `${Math.round(stroke.size)}${stroke.erase ? "e" : ""}:${points}`;
    })
    .join(";");
}

const STROKE = /^(\d+)(e?):(.+)$/;

export function decodeStrokes(text: string): Stroke[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(";").map((part) => {
    const match = STROKE.exec(part.trim());
    if (!match) throw new Error("a stroke is not in the form size:x,y x,y");
    const [, size, erase, rest] = match as unknown as [string, string, string, string];
    const points = rest.split(/\s+/).map((pair): Point => {
      const [x, y] = pair.split(",").map(Number);
      if (x === undefined || y === undefined || Number.isNaN(x) || Number.isNaN(y)) {
        throw new Error("a point is not in the form x,y");
      }
      return { x, y };
    });
    return { size: Number(size), erase: erase === "e", points };
  });
}
