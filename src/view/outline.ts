/**
 * The moving dashed line around what is painted, as image editors show a selection.
 * It is made from the paint itself with canvas operations, so it costs the same
 * however complicated the painted shape is.
 */
export class Outline {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly edge: HTMLCanvasElement;
  private readonly tile: HTMLCanvasElement;
  private pattern: CanvasPattern | null = null;
  private thickness = 0;
  private phase = 0;
  private timer: number | undefined;
  private shown = false;

  constructor(
    private readonly target: HTMLCanvasElement,
    private readonly paint: HTMLCanvasElement,
  ) {
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("this browser has no 2D canvas");
    this.ctx = ctx;
    this.edge = document.createElement("canvas");
    this.tile = document.createElement("canvas");
  }

  /**
   * Follows the paint as it is now. `perPixel` is how many canvas pixels one screen
   * pixel covers, so the line is about as thick on screen at any size or zoom.
   */
  update(empty: boolean, perPixel: number): void {
    const { target, edge } = this;
    this.shown = !empty;
    if (empty) {
      this.ctx.clearRect(0, 0, target.width, target.height);
      this.stop();
      return;
    }
    edge.width = target.width;
    edge.height = target.height;
    const thickness = Math.max(1, Math.round(perPixel * 1.25));
    const ctx = edge.getContext("2d");
    if (!ctx) return;
    // The paint moved a step in eight directions, minus the paint: a band just outside it.
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      ctx.drawImage(this.paint, dx * thickness, dy * thickness);
    }
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(this.paint, 0, 0);
    if (thickness !== this.thickness || !this.pattern) {
      this.thickness = thickness;
      this.pattern = this.stripes(thickness * 4);
    }
    this.frame();
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!still && this.timer === undefined) {
      this.timer = window.setInterval(() => {
        this.phase = (this.phase + this.thickness) % (this.thickness * 8);
        this.frame();
      }, 140);
    }
  }

  stop(): void {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  private frame(): void {
    const { ctx, target } = this;
    if (!this.shown || !this.pattern) return;
    ctx.save();
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(this.edge, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.translate(this.phase, 0);
    ctx.fillStyle = this.pattern;
    ctx.fillRect(-this.phase, 0, target.width, target.height);
    ctx.restore();
  }

  /** Diagonal black and white stripes, `band` canvas pixels wide each. */
  private stripes(band: number): CanvasPattern | null {
    const size = band * 2;
    this.tile.width = this.tile.height = size;
    const ctx = this.tile.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(band, 0); ctx.lineTo(0, band); ctx.closePath();
    ctx.moveTo(size, 0); ctx.lineTo(size, band); ctx.lineTo(band, size); ctx.lineTo(0, size); ctx.closePath();
    ctx.fill();
    return this.ctx.createPattern(this.tile, "repeat");
  }
}
