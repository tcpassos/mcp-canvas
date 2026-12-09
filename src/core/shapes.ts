import { clamp, type Point, type Size } from "./geometry.js";

/** `to` moved so the box from `from` is a square: what holding Shift does to a shape. */
export function squared(from: Point, to: Point): Point {
  const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  return { x: from.x + Math.sign(to.x - from.x || 1) * side, y: from.y + Math.sign(to.y - from.y || 1) * side };
}

/** The outline of the rectangle with `a` and `b` at opposite corners. */
export function rectangle(a: Point, b: Point): Point[] {
  return [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
}

/** The outline of the ellipse that fits the box from `a` to `b`, as a polygon. */
export function ellipse(a: Point, b: Point): Point[] {
  const rx = Math.abs(b.x - a.x) / 2;
  const ry = Math.abs(b.y - a.y) / 2;
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  // A corner every eight pixels or so of outline: round to the eye, short as text.
  const count = clamp(Math.round((Math.PI * (rx + ry)) / 8), 16, 64);
  return Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / count;
    return { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) };
  });
}

export function within(point: Point, bounds: Size): Point {
  return { x: clamp(point.x, 0, bounds.width), y: clamp(point.y, 0, bounds.height) };
}
