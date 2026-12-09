import type { Size } from "../core/geometry.js";

/** An image of one byte per pixel, row by row: 0 is black, 255 is white. */
export interface GrayImage extends Size {
  readonly data: Uint8Array;
}

/** The strokes the page sent cannot be used. */
export class StrokeError extends Error {}

/** Longest side of the picture the page paints over, by default. */
export const CANVAS_MAX_SIDE = 1024;
/** Longest stroke text accepted. A scribble is a few hundred characters. */
export const STROKES_MAX_CHARS = 20_000;

const STROKE = /^(\d{1,4})(e?):((?:-?\d{1,5},-?\d{1,5})(?: -?\d{1,5},-?\d{1,5})*)$/;

/**
 * The size the page paints at for an image of `image`: the image itself, or shrunk to
 * `maxSide` on its longest side. The same numbers as the Python package gives, which
 * are those of Pillow's `thumbnail`.
 */
export function canvasSize(image: Size, maxSide: number = CANVAS_MAX_SIDE): Size {
  if (image.width <= maxSide && image.height <= maxSide) return { width: image.width, height: image.height };
  const aspect = image.width / image.height;
  const nearest = (value: number, error: (n: number) => number): number => {
    const low = Math.floor(value);
    const high = Math.ceil(value);
    return Math.max(error(high) < error(low) ? high : low, 1);
  };
  if (aspect >= 1) {
    return { width: maxSide, height: nearest(maxSide / aspect, (n) => (n === 0 ? 0 : Math.abs(aspect - maxSide / n))) };
  }
  return { width: nearest(maxSide * aspect, (n) => Math.abs(aspect - n / maxSide)), height: maxSide };
}

/**
 * The strokes as a black and white image of `size`: white is painted.
 *
 * `canvas` is the size the page painted at (the `width` and `height` of its config).
 * Leave it out when that was `canvasSize(size)`.
 */
export function drawMask(strokes: string, size: Size, options: { canvas?: Size } = {}): GrayImage {
  const text = (strokes ?? "").trim();
  if (!text) throw new StrokeError("nothing is painted");
  if (text.length > STROKES_MAX_CHARS) throw new StrokeError("too many strokes");
  const canvas = options.canvas ?? canvasSize(size);
  const scale = size.width / canvas.width;
  const data = new Uint8Array(size.width * size.height);
  for (const part of text.split(";")) {
    const match = STROKE.exec(part.trim());
    if (!match) throw new StrokeError("a stroke is not in the form size:x,y x,y");
    const brush = Number(match[1]);
    if (brush < 1 || brush > Math.max(canvas.width, canvas.height)) throw new StrokeError("brush size out of range");
    const fill = match[2] ? 0 : 255;
    const points = (match[3] ?? "").split(" ").map((pair) => {
      const [x = 0, y = 0] = pair.split(",").map(Number);
      if (x < -brush || x > canvas.width + brush || y < -brush || y > canvas.height + brush) {
        throw new StrokeError("a stroke leaves the canvas");
      }
      return { x: x * scale, y: y * scale };
    });
    const radius = Math.max(1, Math.round(brush * scale)) / 2;
    points.forEach((point, index) => {
      capsule(data, size, points[Math.max(0, index - 1)] ?? point, point, radius, fill);
    });
  }
  if (!data.some((value) => value !== 0)) throw new StrokeError("nothing is painted");
  return { width: size.width, height: size.height, data };
}

/** The strokes as a drawing of `size`: dark lines on white. */
export function drawSketch(strokes: string, size: Size, options: { canvas?: Size } = {}): GrayImage {
  const mask = drawMask(strokes, size, options);
  return { width: mask.width, height: mask.height, data: mask.data.map((value) => 255 - value) };
}

/** Fills every pixel whose centre is within `radius` of the line from `a` to `b`. */
function capsule(
  data: Uint8Array, size: Size, a: { x: number; y: number }, b: { x: number; y: number },
  radius: number, fill: number,
): void {
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius));
  const right = Math.min(size.width - 1, Math.ceil(Math.max(a.x, b.x) + radius));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius));
  const bottom = Math.min(size.height - 1, Math.ceil(Math.max(a.y, b.y) + radius));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const reach = radius * radius;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const along = length2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length2));
      const px = x - (a.x + along * dx);
      const py = y - (a.y + along * dy);
      if (px * px + py * py <= reach) data[y * size.width + x] = fill;
    }
  }
}
