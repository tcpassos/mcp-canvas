import type { Point, Size } from "../core/geometry.js";
import { decodeLayers, type Mark, MARKS_MAX_CHARS } from "../core/mark.js";

/** An image of one byte per pixel, row by row: 0 is black, 255 is white. */
export interface GrayImage extends Size {
  readonly data: Uint8Array;
}

/** What the page sent cannot be used. */
export class StrokeError extends Error {}

/** Longest side of the picture the page paints over, by default. */
export const CANVAS_MAX_SIDE = 1024;
/** Longest text accepted. A scribble is a few hundred characters. */
export const STROKES_MAX_CHARS = MARKS_MAX_CHARS;
/** How far outside the canvas the corner of an area may be. */
const SLACK = 16;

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

export interface DrawOptions {
  /**
   * The size the page painted at (the `width` and `height` of its config). Leave it
   * out when that was `canvasSize(size)`.
   */
  canvas?: Size;
}

/**
 * What the page sent, as one black and white image of `size` per region that has
 * something painted: white is painted. A canvas without regions gives one image with
 * an empty name.
 */
export function drawRegions(strokes: string, size: Size, options: DrawOptions = {}): { name: string; mask: GrayImage }[] {
  const text = (strokes ?? "").trim();
  if (!text) throw new StrokeError("nothing is painted");
  if (text.length > STROKES_MAX_CHARS) throw new StrokeError("too much is drawn");
  const canvas = options.canvas ?? canvasSize(size);
  let layers;
  try {
    layers = decodeLayers(text);
  } catch (error) {
    throw new StrokeError(error instanceof Error ? error.message : String(error));
  }
  const regions = layers
    .map((layer) => ({ name: layer.name, mask: raster(layer.marks, size, canvas) }))
    .filter((region) => region.mask.data.some((value) => value !== 0));
  if (!regions.length) throw new StrokeError("nothing is painted");
  return regions;
}

/** What the page sent as one black and white image of `size`: white is painted, in any region. */
export function drawMask(strokes: string, size: Size, options: DrawOptions = {}): GrayImage {
  const [first, ...rest] = drawRegions(strokes, size, options).map((region) => region.mask);
  const data = Uint8Array.from((first as GrayImage).data);
  for (const mask of rest) mask.data.forEach((value, index) => {
    if (value) data[index] = 255;
  });
  return { width: size.width, height: size.height, data };
}

/** What the page sent as a drawing of `size`: dark lines on white. */
export function drawSketch(strokes: string, size: Size, options: DrawOptions = {}): GrayImage {
  const mask = drawMask(strokes, size, options);
  return { width: mask.width, height: mask.height, data: mask.data.map((value) => 255 - value) };
}

function raster(marks: readonly Mark[], size: Size, canvas: Size): GrayImage {
  const scale = size.width / canvas.width;
  const data = new Uint8Array(size.width * size.height);
  const scaled = (point: Point, slack: number): Point => {
    if (point.x < -slack || point.x > canvas.width + slack || point.y < -slack || point.y > canvas.height + slack) {
      throw new StrokeError("a mark leaves the canvas");
    }
    return { x: point.x * scale, y: point.y * scale };
  };
  for (const mark of marks) {
    if (mark.kind === "invert") {
      data.forEach((value, index) => {
        data[index] = 255 - value;
      });
    } else if (mark.kind === "area") {
      const rings = mark.rings.map((ring) => ring.map((point) => scaled(point, SLACK)));
      polygon(data, size, rings, mark.erase ? 0 : 255);
    } else {
      if (mark.size < 1 || mark.size > Math.max(canvas.width, canvas.height)) throw new StrokeError("brush size out of range");
      const points = mark.points.map((point) => scaled(point, mark.size));
      const radius = Math.max(1, Math.round(mark.size * scale)) / 2;
      points.forEach((point, index) => {
        capsule(data, size, points[Math.max(0, index - 1)] ?? point, point, radius, mark.erase ? 0 : 255);
      });
    }
  }
  return { width: size.width, height: size.height, data };
}

/**
 * Fills what the rings enclose: a pixel is inside when a line from its centre crosses
 * the rings an odd number of times. The outline itself is drawn a pixel wide on top,
 * so a filled patch meets the paint around it.
 */
function polygon(data: Uint8Array, size: Size, rings: readonly Point[][], fill: number): void {
  for (let y = 0; y < size.height; y++) {
    const level = y + 0.5;
    const crossings: number[] = [];
    for (const ring of rings) {
      ring.forEach((a, index) => {
        const b = ring[(index + 1) % ring.length] as Point;
        if ((a.y <= level) !== (b.y <= level)) crossings.push(a.x + ((level - a.y) / (b.y - a.y)) * (b.x - a.x));
      });
    }
    crossings.sort((p, q) => p - q);
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const from = Math.max(0, Math.ceil((crossings[index] as number) - 0.5));
      const to = Math.min(size.width - 1, Math.floor((crossings[index + 1] as number) - 0.5));
      for (let x = from; x <= to; x++) data[y * size.width + x] = fill;
    }
  }
  for (const ring of rings) {
    ring.forEach((a, index) => capsule(data, size, a, ring[(index + 1) % ring.length] as Point, 0.75, fill));
  }
}

/** Fills every pixel whose centre is within `radius` of the line from `a` to `b`. */
function capsule(data: Uint8Array, size: Size, a: Point, b: Point, radius: number, fill: number): void {
  // Points are pixel corners and pixel centres are half a pixel on, as on the page.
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
