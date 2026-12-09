import type { Point } from "./geometry.js";

/**
 * What a bucket fills: the outline of the connected patch around `seed` that is like
 * the seed (painted or not), as rings for an `Area`. `painted(index)` says whether
 * the pixel at `index` (row by row) is painted. Answers with no rings when `seed` is
 * outside the canvas.
 */
export function floodRings(
  painted: (index: number) => boolean, width: number, height: number, seed: Point,
): Point[][] {
  const sx = Math.floor(seed.x);
  const sy = Math.floor(seed.y);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return [];
  const like = painted(sy * width + sx);
  const patch = new Uint8Array(width * height);
  const stack = [sy * width + sx];
  patch[sy * width + sx] = 1;
  while (stack.length) {
    const index = stack.pop() as number;
    const x = index % width;
    const visit = (next: number): void => {
      if (patch[next] === 0 && painted(next) === like) {
        patch[next] = 1;
        stack.push(next);
      }
    };
    if (x > 0) visit(index - 1);
    if (x < width - 1) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index < width * (height - 1)) visit(index + width);
  }
  return tidy(trace(patch, width, height));
}

/**
 * The outlines of a patch of pixels, along the pixel edges: its outer edge and one
 * ring per hole. Corners are pixel corners, so (0,0) to (width,height).
 */
export function trace(patch: Uint8Array, width: number, height: number): Point[][] {
  const across = width + 1;
  // Up to two edges leave a corner (where two pixels of the patch touch diagonally).
  const first = new Int32Array(across * (height + 1)).fill(-1);
  const second = new Int32Array(across * (height + 1)).fill(-1);
  const edge = (from: number, to: number): void => {
    if (first[from] === -1) first[from] = to;
    else second[from] = to;
  };
  const inside = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && patch[y * width + x] === 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (patch[y * width + x] !== 1) continue;
      const corner = y * across + x;
      // Edges run with the patch on their right, so the outer ring goes clockwise.
      if (!inside(x, y - 1)) edge(corner, corner + 1);
      if (!inside(x + 1, y)) edge(corner + 1, corner + 1 + across);
      if (!inside(x, y + 1)) edge(corner + 1 + across, corner + across);
      if (!inside(x - 1, y)) edge(corner + across, corner);
    }
  }
  const rings: Point[][] = [];
  for (let start = 0; start < first.length; start++) {
    while (first[start] !== -1) {
      const ring: Point[] = [];
      let corner = start;
      do {
        ring.push({ x: corner % across, y: Math.floor(corner / across) });
        const next = first[corner] as number;
        first[corner] = second[corner] as number;
        second[corner] = -1;
        corner = next;
      } while (corner !== start);
      rings.push(ring);
    }
  }
  return rings;
}

/** Twice the area a ring encloses; the sign says which way round it goes. */
export function area2(ring: readonly Point[]): number {
  let sum = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length] as Point;
    sum += point.x * next.y - next.x * point.y;
  });
  return sum;
}

/**
 * Rings short enough to send: the stairs of a pixel outline straightened, specks
 * dropped, and the tolerance doubled until all of it is at most `budget` corners.
 */
export function tidy(rings: readonly Point[][], budget = 800): Point[][] {
  const kept = rings.filter((ring) => Math.abs(area2(ring)) >= 24);
  const rest = kept.length ? kept : rings.slice(0, 1);
  for (let tolerance = 1; ; tolerance *= 2) {
    const simple = rest.map((ring) => simplify(ring, tolerance)).filter((ring) => ring.length >= 3);
    const corners = simple.reduce((total, ring) => total + ring.length, 0);
    if (corners <= budget || tolerance >= 16) return simple;
  }
}

/** A closed ring with the corners that stray less than `tolerance` from it left out. */
export function simplify(ring: readonly Point[], tolerance: number): Point[] {
  if (ring.length <= 4) return [...ring];
  // Cut the ring at its first corner and at the corner farthest from it: two open lines.
  const origin = ring[0] as Point;
  let far = 0;
  let reach = -1;
  ring.forEach((point, index) => {
    const d = (point.x - origin.x) ** 2 + (point.y - origin.y) ** 2;
    if (d > reach) {
      reach = d;
      far = index;
    }
  });
  const keep = new Uint8Array(ring.length + 1);
  keep[0] = keep[far] = keep[ring.length] = 1;
  const at = (index: number): Point => ring[index % ring.length] as Point;
  const spans: [number, number][] = [[0, far], [far, ring.length]];
  while (spans.length) {
    const [from, to] = spans.pop() as [number, number];
    const a = at(from);
    const b = at(to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    let worst = -1;
    let off = tolerance;
    for (let index = from + 1; index < to; index++) {
      const p = at(index);
      const d = length === 0 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / length;
      if (d > off) {
        off = d;
        worst = index;
      }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      spans.push([from, worst], [worst, to]);
    }
  }
  return ring.filter((_, index) => keep[index] === 1);
}
