import { clamp, type Point, type Size } from "./geometry.js";

/** How the picture sits in its frame: `scale` times larger, moved by `x`, `y` frame pixels. */
export interface View {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export const FIT: View = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;

/** Keeps the picture covering the frame: no zoom below 1, no empty band at an edge. */
export function settle(view: View, frame: Size): View {
  const scale = clamp(view.scale, 1, MAX_SCALE);
  return {
    scale,
    x: clamp(view.x, frame.width * (1 - scale), 0),
    y: clamp(view.y, frame.height * (1 - scale), 0),
  };
}

/** Zooms by `factor`, keeping the place under `anchor` (frame pixels) where it is. */
export function zoomAt(view: View, factor: number, anchor: Point, frame: Size): View {
  const scale = clamp(view.scale * factor, 1, MAX_SCALE);
  const ratio = scale / view.scale;
  return settle(
    { scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio },
    frame,
  );
}

export function panBy(view: View, dx: number, dy: number, frame: Size): View {
  return settle({ scale: view.scale, x: view.x + dx, y: view.y + dy }, frame);
}
