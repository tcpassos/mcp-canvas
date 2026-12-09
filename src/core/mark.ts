import type { Point } from "./geometry.js";

/** One movement of the brush: its width, whether it erases, and where it went. */
export interface Stroke {
  readonly kind: "stroke";
  /** Brush width in canvas pixels. */
  readonly size: number;
  readonly erase: boolean;
  readonly points: readonly Point[];
}

/**
 * A filled shape: a rectangle, an ellipse, what a lasso went around, what the bucket
 * filled. Each ring is a closed outline; where rings overlap an odd number of times
 * is inside (so a second ring within the first is a hole).
 */
export interface Area {
  readonly kind: "area";
  readonly erase: boolean;
  readonly rings: readonly (readonly Point[])[];
}

/** Turns what is painted so far into what is not, and the reverse. */
export interface Invert {
  readonly kind: "invert";
}

export type Mark = Stroke | Area | Invert;

/** What was drawn for one region, in order. A canvas without regions has one layer. */
export interface Layer {
  readonly id: number;
  /** Shown to the user and sent to the server. Empty on a canvas without regions. */
  readonly name: string;
  /** Which colour of the palette it is shown in. */
  readonly color: number;
  readonly marks: readonly Mark[];
}

/** Longest text the page sends and a server accepts. A scribble is a few hundred characters. */
export const MARKS_MAX_CHARS = 60_000;
export const NAME_MAX_CHARS = 24;

const pair = (p: Point): string => `${Math.round(p.x)},${Math.round(p.y)}`;

/**
 * Marks as text, the form a server receives them in, joined by `;` in the order they
 * were drawn. Coordinates are whole canvas pixels.
 *
 * - a stroke: `size:x,y x,y ...`, with an `e` after the size for an eraser stroke;
 * - an area: `a:x,y x,y x,y`, rings separated by `|`, `ae:` when it erases;
 * - an invert: `i`.
 *
 * Text rather than a picture keeps the message short enough for a chat program to
 * show when it asks the user to confirm it.
 */
export function encodeMarks(marks: readonly Mark[]): string {
  return marks
    .map((mark) => {
      if (mark.kind === "invert") return "i";
      if (mark.kind === "area") {
        return `a${mark.erase ? "e" : ""}:${mark.rings.map((ring) => ring.map(pair).join(" ")).join("|")}`;
      }
      return `${Math.round(mark.size)}${mark.erase ? "e" : ""}:${mark.points.map(pair).join(" ")}`;
    })
    .join(";");
}

/** A region's name as it can travel in the text: one line, no `=` or `;`. */
export function cleanName(name: string): string {
  return name.replace(/[=;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX_CHARS);
}

/**
 * Layers as text. Without regions that is the marks of the one layer. With regions
 * (`named`) it is one line per region that has something painted: `name=marks`.
 */
export function encodeLayers(layers: readonly Layer[], named: boolean): string {
  if (!named) return encodeMarks(layers.flatMap((layer) => layer.marks));
  return layers
    .filter((layer) => layer.marks.length > 0)
    .map((layer) => `${cleanName(layer.name)}=${encodeMarks(layer.marks)}`)
    .join("\n");
}

const POINTS = "-?\\d{1,5},-?\\d{1,5}(?: -?\\d{1,5},-?\\d{1,5})*";
const STROKE = new RegExp(`^(\\d{1,4})(e?):(${POINTS})$`);
const AREA = new RegExp(`^a(e?):(${POINTS}(?:\\|${POINTS})*)$`);

function points(text: string): Point[] {
  return text.split(" ").map((item): Point => {
    const [x = 0, y = 0] = item.split(",").map(Number);
    return { x, y };
  });
}

export function decodeMarks(text: string): Mark[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(";").map((part): Mark => {
    const item = part.trim();
    if (item === "i") return { kind: "invert" };
    const area = AREA.exec(item);
    if (area) {
      const rings = (area[2] ?? "").split("|").map(points);
      if (rings.some((ring) => ring.length < 3)) throw new Error("an area needs three points or more");
      return { kind: "area", erase: area[1] === "e", rings };
    }
    const stroke = STROKE.exec(item);
    if (!stroke) throw new Error("a mark is not in the form size:x,y x,y, a:x,y x,y x,y or i");
    return { kind: "stroke", size: Number(stroke[1]), erase: stroke[2] === "e", points: points(stroke[3] ?? "") };
  });
}

/** The reverse of `encodeLayers`. Text without names is one layer with an empty name. */
export function decodeLayers(text: string): { name: string; marks: Mark[] }[] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.some((line) => line.includes("="))) {
    const marks = decodeMarks(lines.join(";"));
    return marks.length ? [{ name: "", marks }] : [];
  }
  return lines.map((line) => {
    const at = line.indexOf("=");
    if (at < 0) throw new Error("a region is not in the form name=marks");
    return { name: line.slice(0, at).trim(), marks: decodeMarks(line.slice(at + 1)) };
  });
}
