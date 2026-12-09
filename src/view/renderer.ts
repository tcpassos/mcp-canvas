import type { Layer, Mark } from "../core/mark.js";

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  if (!ctx) throw new Error("this browser has no 2D canvas");
  return ctx;
}

/** Draws one mark in `color` on a layer's own canvas. An erasing mark takes paint away. */
export function paintMark(ctx: CanvasRenderingContext2D, mark: Mark, color: string): void {
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.lineCap = ctx.lineJoin = "round";
  if (mark.kind === "invert") {
    // Over opaque paint, `xor` with a full sheet leaves exactly what was not painted.
    ctx.globalCompositeOperation = "xor";
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  } else if (mark.kind === "area") {
    ctx.globalCompositeOperation = mark.erase ? "destination-out" : "source-over";
    ctx.beginPath();
    for (const ring of mark.rings) {
      ring.forEach((point, index) => (index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)));
      ctx.closePath();
    }
    ctx.fill("evenodd");
    ctx.lineWidth = 1.5; // closes the hairline between a filled patch and the paint around it
    ctx.stroke();
  } else {
    ctx.globalCompositeOperation = mark.erase ? "destination-out" : "source-over";
    const [first, ...rest] = mark.points;
    if (!first) return ctx.restore();
    ctx.beginPath();
    if (rest.every((point) => point.x === first.x && point.y === first.y)) {
      ctx.arc(first.x, first.y, mark.size / 2, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.lineWidth = mark.size;
      ctx.moveTo(first.x, first.y);
      for (const point of rest) ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

interface Sheet {
  readonly canvas: HTMLCanvasElement;
  marks: readonly Mark[] | null;
  color: string;
}

/**
 * Draws the layers on the paint canvas. Each layer is kept as a picture of its own,
 * so a mark in progress costs one copy and one mark, however much is already drawn,
 * and an eraser only reaches the layer it works on.
 */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sheets = new Map<number, Sheet>();
  private readonly scratch: HTMLCanvasElement;

  constructor(private readonly target: HTMLCanvasElement) {
    this.ctx = context(target);
    this.scratch = this.blank();
  }

  /**
   * `layers` in order, later ones on top; `colorOf` gives each its colour, `hidden`
   * the ones to leave out. `draft` is a mark not yet in the document.
   */
  render(
    layers: readonly Layer[], colorOf: (layer: Layer) => string, hidden: ReadonlySet<number>,
    draft: { layer: number; mark: Mark } | null,
  ): void {
    this.ctx.clearRect(0, 0, this.target.width, this.target.height);
    for (const id of [...this.sheets.keys()]) {
      if (!layers.some((layer) => layer.id === id)) this.sheets.delete(id);
    }
    for (const layer of layers) {
      const sheet = this.sheet(layer, colorOf(layer));
      if (hidden.has(layer.id)) continue;
      if (draft?.layer === layer.id) {
        const scratch = context(this.scratch);
        scratch.clearRect(0, 0, this.scratch.width, this.scratch.height);
        scratch.drawImage(sheet.canvas, 0, 0);
        paintMark(scratch, draft.mark, sheet.color);
        this.ctx.drawImage(this.scratch, 0, 0);
      } else {
        this.ctx.drawImage(sheet.canvas, 0, 0);
      }
    }
  }

  /** The pixels of one layer as drawn so far (RGBA), for a tool that needs to look. */
  pixels(layer: Layer, color: string): ImageData {
    const sheet = this.sheet(layer, color);
    return context(sheet.canvas).getImageData(0, 0, sheet.canvas.width, sheet.canvas.height);
  }

  private sheet(layer: Layer, color: string): Sheet {
    let sheet = this.sheets.get(layer.id);
    if (!sheet) {
      sheet = { canvas: this.blank(), marks: null, color };
      this.sheets.set(layer.id, sheet);
    }
    if (sheet.marks !== layer.marks || sheet.color !== color) {
      const ctx = context(sheet.canvas);
      const drawn = sheet.marks;
      // One more mark on top of what is there: the common case, and the cheap one.
      const grown = drawn !== null && sheet.color === color && layer.marks.length === drawn.length + 1
        && drawn.every((mark, index) => mark === layer.marks[index]);
      if (!grown) ctx.clearRect(0, 0, sheet.canvas.width, sheet.canvas.height);
      for (const mark of grown ? layer.marks.slice(-1) : layer.marks) paintMark(ctx, mark, color);
      sheet.marks = layer.marks;
      sheet.color = color;
    }
    return sheet;
  }

  private blank(): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = this.target.width;
    canvas.height = this.target.height;
    return canvas;
  }
}
