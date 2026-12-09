import { type CanvasConfig, findConfig, parseConfig } from "../core/config.js";
import { CanvasDocument } from "../core/document.js";
import { distance, type Point, type Size } from "../core/geometry.js";
import { encodeStrokes } from "../core/stroke.js";
import { FIT, panBy, type View, zoomAt } from "../core/viewport.js";
import { type DisplayMode, type Host, payload, type ToolResult } from "../host/host.js";
import { PanTool } from "../tools/panTool.js";
import { StrokeTool } from "../tools/strokeTool.js";
import type { PointerPlace, Tool, ToolContext } from "../tools/tool.js";
import { Renderer } from "../view/renderer.js";
import type { Dom } from "./dom.js";

const MASK_COLOR = "#ff2d55";
const PEN_COLOR = "#111";
const ZOOM_STEP = 1.5;

/** The editor: it joins the document, the tools, the view and the host. */
export class Editor {
  private readonly document = new CanvasDocument();
  private readonly brush = new StrokeTool("brush", false);
  private readonly eraser = new StrokeTool("eraser", true);
  private readonly mover = new PanTool();
  private readonly context: ToolContext;

  private config: CanvasConfig | null = null;
  private renderer: Renderer | null = null;
  private selected: Tool = this.brush;
  /** The tool the pointer that is down belongs to, and that pointer. */
  private active: { tool: Tool; pointer: number } | null = null;
  private readonly touches = new Map<number, Point>();
  private pinch: { distance: number; middle: Point } | null = null;
  private view: View = FIT;
  private mode: DisplayMode = "inline";
  private spaceHeld = false;
  /** Whether a mouse or pen is over the frame: Space moves the picture only then. */
  private hovering = false;
  private ringTimer: number | undefined;

  constructor(
    private readonly host: Host,
    private readonly dom: Dom,
  ) {
    this.context = {
      brushSize: (erase) => this.brushSize(erase),
      segment: (from, to, size, erase) => this.renderer?.segment(from, to, size, erase),
      commit: (stroke) => this.document.add(stroke),
      pan: (dx, dy) => this.show(panBy(this.view, dx, dy, this.frameSize())),
    };
    this.document.subscribe(() => this.refresh());
  }

  /** Connects to the host and waits for the tool result that says what to show. */
  async start(): Promise<void> {
    this.listen();
    this.host.onToolResult((result) => void this.open(result));
    this.host.onDisplayMode((mode) => this.shown(mode));
    try {
      const info = await this.host.connect();
      this.dom.expand.hidden = !info.availableDisplayModes.includes("fullscreen");
      this.shown(info.displayMode);
    } catch (error) {
      this.say(`This chat program did not answer: ${message(error)}`, true);
    }
  }

  // ---- Opening -----------------------------------------------------------------

  private async open(result: ToolResult): Promise<void> {
    if (this.config) return;
    try {
      const found = findConfig(result);
      if (found === undefined) {
        payload(result); // throws with the tool's own words when it failed
        throw new Error("the tool sent no canvas config");
      }
      const config = parseConfig(found);
      this.config = config;
      const { dom } = this;
      dom.paint.width = config.width;
      dom.paint.height = config.height;
      dom.frame.style.setProperty("--ratio", String(config.width / config.height));
      dom.frame.style.setProperty("--natural-width", `${config.width}px`);
      this.renderer = new Renderer(dom.paint, config.mode === "sketch" ? PEN_COLOR : MASK_COLOR);
      if (config.mode === "sketch") {
        dom.frame.classList.add("sheet");
        dom.picture.hidden = true;
        dom.sizing.hidden = true;
        dom.brush.textContent = "Pen";
      } else {
        // The brush is sized against the picture, so it is as easy to use on a phone,
        // where the picture is shown small, as on a large screen.
        dom.size.min = String(Math.round(config.width / 80));
        dom.size.max = String(Math.round(config.width / 3));
        dom.size.value = String(Math.round(config.width / 12));
        await this.loadPicture(config);
      }
      dom.frame.hidden = false;
      dom.bar.hidden = false;
      this.refresh();
      this.say(config.labels.hint ?? (config.mode === "sketch"
        ? "Draw what the image should follow, then press Done."
        : "Paint over the area to change, then press Done."));
    } catch (error) {
      this.config = null;
      this.say(`Could not open the canvas: ${message(error)}`, true);
    }
  }

  private async loadPicture(config: CanvasConfig): Promise<void> {
    let image = config.image;
    if (!image && config.imageTool) {
      const result = await this.host.callTool(config.imageTool.name, config.imageTool.arguments);
      payload(result);
      const block = result.content?.find((c) => c.type === "image");
      if (block?.data && block.mimeType) image = { mimeType: block.mimeType, data: block.data };
    }
    if (!image) throw new Error("no image came");
    this.dom.picture.src = `data:${image.mimeType};base64,${image.data}`;
    await this.dom.picture.decode();
  }

  // ---- Saving ------------------------------------------------------------------

  private async save(): Promise<void> {
    const config = this.config;
    if (!config) return;
    if (this.document.isEmpty) {
      this.say(config.mode === "sketch" ? "Draw something first." : "Paint an area first.");
      return;
    }
    this.dom.done.disabled = true;
    this.say("Saving…");
    try {
      const answer = payload(await this.host.callTool(config.saveTool.name, {
        ...config.saveTool.arguments,
        [config.strokesArgument]: encodeStrokes(this.document.strokes),
      }));
      if (typeof answer["error"] === "string") throw new Error(answer["error"]);
      const told = typeof answer["message"] === "string" ? answer["message"] : undefined;
      this.say(told ?? config.labels.saved ?? "Saved. Now say in the chat what to do with it.");
    } catch (error) {
      this.say(`Could not save: ${message(error)}`, true);
    }
    this.dom.done.disabled = false;
  }

  // ---- Tools and buttons -------------------------------------------------------

  private listen(): void {
    const { dom } = this;
    dom.brush.addEventListener("click", () => this.select(this.brush));
    dom.eraser.addEventListener("click", () => this.select(this.eraser));
    dom.move.addEventListener("click", () => this.select(this.mover));
    dom.undo.addEventListener("click", () => this.document.undo());
    dom.redo.addEventListener("click", () => this.document.redo());
    dom.clear.addEventListener("click", () => this.document.clear());
    dom.done.addEventListener("click", () => void this.save());
    dom.zoomIn.addEventListener("click", () => this.zoom(ZOOM_STEP));
    dom.zoomOut.addEventListener("click", () => this.zoom(1 / ZOOM_STEP));
    dom.expand.addEventListener("click", () => void this.toggleFull());
    dom.size.addEventListener("input", () => {
      this.ringAt(null);
      this.ringTimer = window.setTimeout(() => this.hideRing(), 900);
    });

    dom.frame.addEventListener("pointerdown", (event) => this.pointerDown(event));
    dom.frame.addEventListener("pointermove", (event) => this.pointerMove(event));
    for (const type of ["pointerup", "pointercancel"] as const) {
      dom.frame.addEventListener(type, (event) => this.pointerUp(event, type === "pointercancel"));
    }
    dom.frame.addEventListener("pointerenter", (event) => {
      this.hovering = event.pointerType !== "touch";
    });
    dom.frame.addEventListener("pointerleave", () => {
      this.hovering = false;
      if (!this.active) this.hideRing();
    });
    dom.frame.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return; // a plain wheel scrolls the chat
      event.preventDefault();
      this.show(zoomAt(this.view, event.deltaY < 0 ? 1.2 : 1 / 1.2, this.place(event).frame, this.frameSize()));
    }, { passive: false });

    window.addEventListener("keydown", (event) => this.key(event));
    window.addEventListener("keyup", (event) => {
      if (event.code !== "Space" || !this.spaceHeld) return;
      event.preventDefault();
      this.setSpace(false);
    });
    window.addEventListener("blur", () => this.setSpace(false));

    new ResizeObserver(() => {
      this.host.notifySize({
        width: Math.ceil(document.documentElement.scrollWidth),
        height: Math.ceil(document.documentElement.scrollHeight),
      });
      this.show(this.view);
    }).observe(document.body);
  }

  private select(tool: Tool): void {
    this.selected = tool;
    this.refresh();
  }

  private key(event: KeyboardEvent): void {
    const command = event.ctrlKey || event.metaKey;
    const letter = event.key.toLowerCase();
    if (command && letter === "z") {
      event.preventDefault();
      if (event.shiftKey) this.document.redo();
      else this.document.undo();
    } else if (command && letter === "y") {
      event.preventDefault();
      this.document.redo();
    } else if (event.code === "Space" && this.hovering) {
      event.preventDefault(); // not a press of whichever button has the focus
      this.setSpace(true);
    } else if ((event.key === "[" || event.key === "]") && !this.dom.sizing.hidden) {
      const step = Math.max(1, Math.round(Number(this.dom.size.max) / 20));
      this.dom.size.value = String(Number(this.dom.size.value) + (event.key === "]" ? step : -step));
      this.dom.size.dispatchEvent(new Event("input"));
    }
  }

  private setSpace(held: boolean): void {
    this.spaceHeld = held;
    this.dom.frame.classList.toggle("moving", held || this.selected === this.mover);
    if (held) this.hideRing();
  }

  private brushSize(erase: boolean): number {
    const config = this.config;
    if (config?.mode === "sketch") {
      // A thin pen, and an eraser a few times wider.
      return Math.max(2, Math.round(config.width / 160)) * (erase ? 6 : 1);
    }
    return Number(this.dom.size.value);
  }

  /** Buttons and the paint follow the document and the selected tool. */
  private refresh(): void {
    const { dom } = this;
    this.renderer?.redraw(this.document.strokes);
    dom.undo.disabled = !this.document.canUndo;
    dom.redo.disabled = !this.document.canRedo;
    dom.clear.disabled = this.document.isEmpty;
    dom.brush.setAttribute("aria-pressed", String(this.selected === this.brush));
    dom.eraser.setAttribute("aria-pressed", String(this.selected === this.eraser));
    dom.move.setAttribute("aria-pressed", String(this.selected === this.mover));
    dom.frame.classList.toggle("moving", this.spaceHeld || this.selected === this.mover);
    dom.zoomOut.disabled = this.view.scale <= 1;
  }

  // ---- Pointers ----------------------------------------------------------------

  private pointerDown(event: PointerEvent): void {
    if (!this.config) return;
    event.preventDefault();
    const place = this.place(event);
    if (event.pointerType === "touch") {
      this.touches.set(event.pointerId, place.frame);
      if (this.touches.size === 2) {
        // A second finger: what the first one drew was the start of a pinch.
        this.finish(true);
        this.pinch = this.span();
        this.hideRing();
        return;
      }
      if (this.touches.size > 2) return;
    }
    if (this.active) return;
    const tool = this.spaceHeld || event.button === 1 ? this.mover : this.selected;
    this.dom.frame.setPointerCapture(event.pointerId);
    this.active = { tool, pointer: event.pointerId };
    tool.down(place, this.context);
    this.ring(tool, place);
  }

  private pointerMove(event: PointerEvent): void {
    const place = this.place(event);
    if (event.pointerType === "touch" && this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, place.frame);
      if (this.pinch && this.touches.size === 2) {
        const now = this.span();
        const frame = this.frameSize();
        const zoomed = zoomAt(this.view, now.distance / this.pinch.distance, now.middle, frame);
        this.show(panBy(zoomed, now.middle.x - this.pinch.middle.x, now.middle.y - this.pinch.middle.y, frame));
        this.pinch = now;
        return;
      }
    }
    if (this.active?.pointer === event.pointerId) {
      event.preventDefault();
      this.active.tool.move(place, this.context);
      this.ring(this.active.tool, place);
    } else if (!this.active && event.pointerType !== "touch") {
      this.ring(this.spaceHeld ? this.mover : this.selected, place);
    }
  }

  private pointerUp(event: PointerEvent, cancelled: boolean): void {
    if (this.touches.delete(event.pointerId) && this.touches.size < 2) this.pinch = null;
    if (this.active?.pointer !== event.pointerId) return;
    this.finish(cancelled);
    if (event.pointerType === "touch" || cancelled) this.hideRing();
  }

  private finish(cancelled: boolean): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    active.tool.up(this.context, cancelled);
    if (cancelled) this.renderer?.redraw(this.document.strokes);
  }

  /** The two fingers on the frame: how far apart, and the point between them. */
  private span(): { distance: number; middle: Point } {
    const [a, b] = [...this.touches.values()] as [Point, Point];
    return { distance: Math.max(1, distance(a, b)), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  private place(event: { clientX: number; clientY: number }): PointerPlace {
    const box = this.dom.frame.getBoundingClientRect();
    const frame = { x: event.clientX - box.left, y: event.clientY - box.top };
    const perPixel = this.dom.paint.width / box.width;
    return {
      frame,
      canvas: {
        x: ((frame.x - this.view.x) / this.view.scale) * perPixel,
        y: ((frame.y - this.view.y) / this.view.scale) * perPixel,
      },
    };
  }

  private frameSize(): Size {
    const box = this.dom.frame.getBoundingClientRect();
    return { width: box.width, height: box.height };
  }

  // ---- View: zoom, the ring, the whole window ------------------------------------

  private zoom(factor: number): void {
    const frame = this.frameSize();
    this.show(zoomAt(this.view, factor, { x: frame.width / 2, y: frame.height / 2 }, frame));
  }

  private show(view: View): void {
    this.view = view;
    this.dom.world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    this.dom.zoomOut.disabled = view.scale <= 1;
  }

  private ring(tool: Tool, place: PointerPlace): void {
    if (tool.ring === "none") this.hideRing();
    else this.ringAt(place.frame, tool.ring === "erase");
  }

  /** `at` is a place in the frame; without one the ring sits in the middle. */
  private ringAt(at: Point | null, erase = this.selected === this.eraser): void {
    window.clearTimeout(this.ringTimer);
    const frame = this.frameSize();
    const across = Math.max(4, this.brushSize(erase) * (frame.width / this.dom.paint.width) * this.view.scale);
    const centre = at ?? { x: frame.width / 2, y: frame.height / 2 };
    const { ring } = this.dom;
    ring.style.width = ring.style.height = `${across}px`;
    ring.style.transform = `translate(${centre.x - across / 2}px, ${centre.y - across / 2}px)`;
    ring.hidden = false;
    this.dom.frame.classList.toggle("ringed", at !== null);
  }

  private hideRing(): void {
    window.clearTimeout(this.ringTimer);
    this.dom.ring.hidden = true;
    this.dom.frame.classList.remove("ringed");
  }

  private async toggleFull(): Promise<void> {
    try {
      this.shown(await this.host.requestDisplayMode(this.mode === "fullscreen" ? "inline" : "fullscreen"));
    } catch (error) {
      this.say(`Could not change the size: ${message(error)}`, true);
    }
  }

  private shown(mode: DisplayMode): void {
    this.mode = mode;
    document.body.classList.toggle("full", mode === "fullscreen");
    this.dom.expand.setAttribute("aria-pressed", String(mode === "fullscreen"));
  }

  private say(text: string, isError = false): void {
    this.dom.status.textContent = text;
    this.dom.status.className = isError ? "error" : "";
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
