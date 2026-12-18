import {
  type CanvasConfig, findConfig, type InlineImage, isPictureConfig, parseConfig, parsePictureConfig, type PictureConfig,
  type ToolId,
} from "../core/config.js";
import { CanvasDocument } from "../core/document.js";
import { clamp, distance, type Point, type Size } from "../core/geometry.js";
import { decodeLayers, encodeLayers, type Layer, type Mark, MARKS_MAX_CHARS } from "../core/mark.js";
import { FIT, panBy, settle, type View, zoomAt } from "../core/viewport.js";
import { type DisplayMode, type Host, message, NotSent, notSentText, payload, type ToolResult } from "../host/host.js";
import type { Modifiers, PointerPlace, SizedTool, Tool, ToolContext } from "../tools/tool.js";
import { mergeLook, type Look } from "../host/look.js";
import { toolbox, type ToolEntry } from "../tools/toolbox.js";
import { Outline } from "../view/outline.js";
import { Renderer } from "../view/renderer.js";
import type { Dom } from "./dom.js";
import { applyLook } from "./theme.js";
import { draftKey, Drafts } from "./drafts.js";
import { icon, type IconName } from "./icons.js";
import { PictureTaker } from "./picture.js";
import { RegionList } from "./regions.js";

/** One colour per region. A canvas without regions is painted in the first. */
const PALETTE = ["#ff4d6d", "#3fb7ff", "#7be07b", "#c48bff", "#ffd23f", "#ff9f43"] as const;
const INK = "#111";
const ZOOM_STEP = 1.5;
/** How long the mouse is out of the page before what is drawn is saved by itself. */
const LEAVE_WAIT_MS = 700;
/** How long a save may go unanswered before Done works again. */
const SAVE_WAIT_MS = 20000;
/** How long the sheet waits for what the server last saved before it opens empty. */
const RESTORE_WAIT_MS = 4000;
/** Room around the picture in the stage, and the tallest the picture is shown in the chat. */
const MARGIN = 12;
const INLINE_HEIGHT = 560;

const TIPS: Partial<Record<ToolId, string>> = {
  rect: "Drag from corner to corner. Shift keeps it square.",
  ellipse: "Drag from corner to corner. Shift keeps it round.",
  lasso: "Go around the area and let go.",
  fill: "Click inside an outline to fill it.",
  move: "Drag the picture. Space does the same with any tool.",
};

/** The editor: it joins the document, the tools, the view and the host. */
export class Editor {
  private readonly document = new CanvasDocument();
  private readonly context: ToolContext;
  private readonly regionList: RegionList;

  private config: CanvasConfig | null = null;
  /** In picture mode there is no sheet: this takes the user's picture instead. */
  private taker: PictureTaker | null = null;
  /** A tool result is being opened: a chat program may send it more than once. */
  private opening = false;
  private look: Look = {};
  private readonly drafts = new Drafts();
  /** The name this sheet's drawing is kept under, when it has one. */
  private draftKey: string | undefined;
  /** What the save tool was last sent: the same drawing is not sent again by itself. */
  private sent = "";
  private saving = false;
  /** The mouse is outside the page, and the wait before that counts as having left. */
  private away = false;
  private leaving: number | undefined;
  private renderer: Renderer | null = null;
  private outline: Outline | null = null;
  private tools: ToolEntry[] = [];
  private mover: ToolEntry | null = null;
  private selected: ToolEntry | null = null;
  /** The brush and the eraser each keep a size, and the range their slider goes over. */
  private readonly sizes: Record<SizedTool, { size: number; min: number; max: number }> = {
    brush: { size: 1, min: 1, max: 1 },
    eraser: { size: 1, min: 1, max: 1 },
  };
  /** The layer being painted, and the ones hidden while the user works. */
  private layerId = 0;
  private readonly hidden = new Set<number>();
  /** The tool the pointer that is down belongs to, that pointer, and whether it erases. */
  private active: { tool: Tool; pointer: number; erase: boolean } | null = null;
  private draft: Mark | null = null;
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
    const editor = this;
    this.context = {
      get bounds(): Size {
        return { width: editor.dom.paint.width, height: editor.dom.paint.height };
      },
      get outlines(): boolean {
        return editor.config?.mode === "sketch";
      },
      brushSize: (of) => this.sizes[of].size,
      draft: (mark) => {
        this.draft = mark;
        this.paint();
      },
      commit: (mark) => this.document.add(this.layerId, mark),
      painted: () => this.painted(),
      pan: (dx, dy) => this.show(panBy(this.view, dx, dy, this.frameSize())),
    };
    this.regionList = new RegionList(dom.regions, {
      select: (id) => {
        this.layerId = id;
        this.chrome();
      },
      toggle: (id) => {
        if (!this.hidden.delete(id)) this.hidden.add(id);
        this.refresh();
      },
      remove: (id) => this.document.removeLayer(id),
      rename: (id, name) => this.document.renameLayer(id, name),
    });
    this.document.subscribe(() => this.refresh());
    this.document.subscribe(() => this.keep());
  }

  /** Connects to the host and waits for the tool result that says what to show. */
  async start(): Promise<void> {
    this.listen();
    this.host.onToolResult((result) => void this.open(result));
    this.host.onDisplayMode((mode) => this.shown(mode));
    this.host.onLook?.((change) => this.dress(change));
    try {
      const info = await this.host.connect();
      this.dress(info.look ?? {});
      this.dom.expand.hidden = !info.availableDisplayModes.includes("fullscreen");
      this.shown(info.displayMode);
    } catch (error) {
      this.say(`This chat program did not answer: ${message(error)}`, "error");
    }
  }

  /** Takes the chat program's theme and colours, or a change to them. */
  private dress(change: Look): void {
    this.look = mergeLook(this.look, change);
    applyLook(document.documentElement, this.look);
  }

  // ---- Opening -----------------------------------------------------------------

  private async open(result: ToolResult): Promise<void> {
    if (this.config || this.taker || this.opening) return;
    this.opening = true;
    try {
      const found = findConfig(result);
      if (found === undefined) {
        payload(result); // throws with the tool's own words when it failed
        throw new Error("the tool sent no canvas config");
      }
      if (isPictureConfig(found)) {
        const asked = parsePictureConfig(found);
        this.taker = new PictureTaker(this.host, this.dom, asked, (text, kind) => this.say(text, kind));
        // The picture given before is only shown: when it does not come, the page opens without it.
        this.taker.open(this.picture(asked).catch(() => null));
        return;
      }
      const config = parseConfig(found);
      const { dom } = this;
      const sketch = config.mode === "sketch";
      dom.paint.width = dom.ants.width = config.width;
      dom.paint.height = dom.ants.height = config.height;
      this.renderer = new Renderer(dom.paint);
      this.outline = sketch ? null : new Outline(dom.ants, dom.paint);
      this.build(config);
      const picture = await this.picture(config);
      if (!sketch && !picture) throw new Error("no image came");
      this.config = config;
      if (picture) await this.setPicture(picture);
      else dom.picture.hidden = true;
      document.body.classList.toggle("sheet", sketch);
      dom.frame.classList.toggle("sheet", sketch);
      dom.title.textContent = sketch ? "Sketch" : "Mark the area";
      dom.dimensions.textContent = `${config.width} × ${config.height} px`;
      for (const element of [dom.invert, dom.compare, dom.overlayRow, dom.coverage, dom.ants]) element.hidden = sketch;
      dom.viewPanel.hidden = sketch && !picture; // nothing to adjust on a bare sheet
      dom.regionsPanel.hidden = !config.regions;
      const names = config.regions ? (config.regions.names.length ? config.regions.names : ["Region 1"]) : [""];
      this.draftKey = undefined; // nothing is kept while the sheet is being set up
      this.document.reset(names.map((name, color) => ({ name, color })));
      const key = draftKey(config);
      // What the browser kept is the newest, saved or not. A chat program that gives
      // the page no storage leaves only what the server has.
      const back = this.putBack(config, names, key === undefined ? undefined : this.drafts.read(key))
        || this.putBack(config, names, await this.lastSaved(config));
      this.draftKey = key;
      // What is on the sheet as it opens is not news: only a change is saved by itself.
      this.sent = this.marks(config);
      this.layerId = this.document.layers[0]?.id ?? 0;
      dom.stage.append(dom.status);
      dom.app.hidden = false;
      this.layout();
      this.refresh();
      // With a mouse, going back to the chat saves, and Done would be one more thing
      // to remember. A finger or a pen never leaves the page: Done is how they save.
      const mouse = window.matchMedia("(hover: hover)").matches;
      dom.done.hidden = mouse;
      const then = mouse ? "then go on in the chat" : "then press Done";
      this.say(back ? "What you drew before is back." : config.labels.hint ?? (sketch
        ? `Draw what the image should follow, ${then}.`
        : `Paint over the area to change, ${then}.`), "hint");
    } catch (error) {
      this.config = null;
      this.say(`Could not open the canvas: ${message(error)}`, "error");
    } finally {
      this.opening = false;
    }
  }

  /** What the server last saved for this sheet, where it says and the host lets the page ask. */
  private async lastSaved(config: CanvasConfig): Promise<string | undefined> {
    const uri = config.strokesResource;
    if (uri === undefined || !this.host.readResource) return undefined;
    const slow = new Promise<undefined>((resolve) => window.setTimeout(resolve, RESTORE_WAIT_MS));
    return await Promise.race([this.host.readResource(uri).catch(() => undefined), slow]);
  }

  /** What is drawn, as it is sent and kept: empty text for an empty sheet. */
  private marks(config: CanvasConfig): string {
    return this.document.isEmpty ? "" : encodeLayers(this.document.layers, config.regions !== undefined);
  }

  /** Puts `text` on the sheet: what was drawn on it before, as it was kept or saved. */
  private putBack(config: CanvasConfig, names: readonly string[], text: string | undefined): boolean {
    if (!text) return false;
    try {
      const kept = decodeLayers(text);
      const layers = names.map((name) => ({ name, marks: [] as Mark[] }));
      for (const region of kept) {
        const same = config.regions ? layers.find((layer) => layer.name === region.name) : layers[0];
        if (same) same.marks.push(...region.marks);
        else if (layers.length < (config.regions?.max ?? 1)) layers.push(region);
      }
      if (layers.every((layer) => layer.marks.length === 0)) return false;
      this.document.restore(layers.map((layer, color) => ({ ...layer, color })));
      return true;
    } catch {
      return false; // kept by another version of the page: the sheet opens empty
    }
  }

  /** Keeps what is drawn, so it is there when the chat program shows the page again. */
  private keep(): void {
    const config = this.config;
    if (!config || this.draftKey === undefined) return;
    const marks = encodeLayers(this.document.layers, config.regions !== undefined);
    this.drafts.write(this.draftKey, marks.length > MARKS_MAX_CHARS ? "" : marks);
  }

  /** The buttons and the sliders this config asks for. */
  private build(config: CanvasConfig): void {
    const { dom } = this;
    const all = toolbox(config.mode);
    this.tools = config.tools.map((id) => all[id]);
    this.mover = all.move;
    this.selected = this.tools.find((entry) => entry.id !== "move") ?? this.tools[0] ?? null;
    const group = (id: ToolId): number => (id === "brush" || id === "eraser" ? 0 : id === "move" ? 2 : 1);
    dom.rail.innerHTML = this.tools.map((entry, index) => {
      const earlier = this.tools[index - 1];
      const rule = earlier && group(earlier.id) !== group(entry.id) ? "<hr>" : "";
      return `${rule}<button class="icon" data-tool="${entry.id}" aria-pressed="false" aria-label="${entry.label}" `
        + `data-tip="${entry.label} · ${entry.key.toUpperCase()}">${icon(entry.id)}</button>`;
    }).join("");
    const icons: [HTMLElement, IconName][] = [
      [dom.undo, "undo"], [dom.redo, "redo"], [dom.clear, "bin"], [dom.invert, "invert"], [dom.compare, "eye"],
      [dom.zoomOut, "minus"], [dom.zoomIn, "plus"], [dom.expand, "expand"],
    ];
    for (const [element, name] of icons) element.innerHTML = icon(name);
    this.sizes.brush = { ...config.brush };
    // On a mask the eraser starts as the brush. On a sketch the pen is thin, so its
    // eraser starts several times wider and can go wider still.
    const wider = config.mode === "sketch" ? 4 : 1;
    const max = config.brush.max * wider;
    this.sizes.eraser = { min: config.brush.min, max, size: Math.min(max, config.brush.size * (wider > 1 ? 6 : 1)) };
  }

  /** The picture the page opens with: sent with the config, or fetched with a tool. */
  private async picture(config: CanvasConfig | PictureConfig): Promise<InlineImage | null> {
    if (config.image) return config.image;
    if (!config.imageTool) return null;
    const result = await this.host.callTool(config.imageTool.name, config.imageTool.arguments);
    payload(result);
    const block = result.content?.find((c) => c.type === "image");
    return block?.data && block.mimeType ? { mimeType: block.mimeType, data: block.data } : null;
  }

  private async setPicture(source: InlineImage | string): Promise<void> {
    const { dom } = this;
    dom.picture.src = typeof source === "string" ? source : `data:${source.mimeType};base64,${source.data}`;
    await dom.picture.decode();
    dom.picture.hidden = false;
    dom.referenceRow.hidden = this.config?.mode !== "sketch";
    if (this.config?.mode === "sketch") dom.viewPanel.hidden = false;
  }

  /** A picture pasted or dropped on a sketch goes under the sheet, to trace over. */
  private trace(files: FileList | undefined | null): boolean {
    const file = [...(files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
    if (!file || this.config?.mode !== "sketch") return false;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        this.setPicture(reader.result).catch((error: unknown) => this.say(`Could not show that picture: ${message(error)}`, "error"));
      }
    });
    reader.readAsDataURL(file);
    return true;
  }

  // ---- Saving ------------------------------------------------------------------

  /**
   * Sends what is drawn to the save tool. `byItself` is the save the page makes when
   * the user goes back to the chat: it says nothing when there is nothing to send, and
   * sends a drawing only once, so a save the user refused is not asked again. A sheet
   * cleared after it was saved is sent empty, so the server forgets it too.
   */
  private async save(byItself = false): Promise<void> {
    const config = this.config;
    if (!config || this.saving || (byItself && (this.opening || this.active))) return;
    const marks = this.marks(config);
    // An empty sheet is sent only to take back what was saved before.
    if (!marks && !this.sent) {
      if (!byItself) this.say(config.mode === "sketch" ? "Draw something first." : "Paint an area first.", "note");
      return;
    }
    if (byItself && marks === this.sent) return;
    if (marks.length > MARKS_MAX_CHARS) {
      if (!byItself) this.say("There is too much drawn to save. Undo some of it, or clear and paint with fewer strokes.", "error");
      return;
    }
    this.sent = marks;
    this.saving = true;
    this.dom.done.disabled = true;
    this.say("Saving…", "note");
    // A chat program that never answers must not leave Done off for good.
    const free = (): void => {
      window.clearTimeout(waiting);
      this.saving = false;
      this.dom.done.disabled = false;
    };
    const waiting = window.setTimeout(free, SAVE_WAIT_MS);
    try {
      const answer = payload(await this.host.callTool(config.saveTool.name, {
        ...config.saveTool.arguments,
        [config.strokesArgument]: marks,
      }).catch((error: unknown) => {
        throw new NotSent(message(error));
      }));
      if (typeof answer["error"] === "string") throw new Error(answer["error"]);
      const told = typeof answer["message"] === "string" ? answer["message"] : undefined;
      this.say(told ?? (marks ? config.labels.saved : undefined) ?? (marks ? "Saved. Now say in the chat what to do with it." : "Nothing is saved for this sheet now."), "note");
    } catch (error) {
      this.say(error instanceof NotSent ? notSentText(error) : `Could not save: ${message(error)}`, "error");
      this.dom.done.hidden = false; // a way to try again without changing the drawing
    }
    free();
    if (this.away) this.left(); // drawn on while that save was on its way
  }

  /** The mouse went out of the page: after a moment, that is the user back in the chat. */
  private left(): void {
    window.clearTimeout(this.leaving);
    this.leaving = window.setTimeout(() => void this.save(true), LEAVE_WAIT_MS);
  }

  // ---- Tools and buttons -------------------------------------------------------

  private listen(): void {
    const { dom } = this;
    dom.rail.addEventListener("click", (event) => {
      const id = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tool]")?.dataset["tool"] : undefined;
      const entry = this.tools.find((candidate) => candidate.id === id);
      if (entry) this.select(entry);
    });
    dom.undo.addEventListener("click", () => this.document.undo());
    dom.redo.addEventListener("click", () => this.document.redo());
    dom.clear.addEventListener("click", () => this.document.clear());
    dom.invert.addEventListener("click", () => this.document.add(this.layerId, { kind: "invert" }));
    dom.done.addEventListener("click", () => void this.save());
    document.documentElement.addEventListener("mouseleave", () => {
      this.away = true;
      this.left();
    });
    document.documentElement.addEventListener("mouseenter", () => {
      this.away = false;
      window.clearTimeout(this.leaving);
    });
    dom.zoomIn.addEventListener("click", () => this.zoom(ZOOM_STEP));
    dom.zoomOut.addEventListener("click", () => this.zoom(1 / ZOOM_STEP));
    dom.zoomLevel.addEventListener("click", (event) => {
      event.stopPropagation();
      dom.zoomMenu.hidden = !dom.zoomMenu.hidden;
    });
    dom.zoomMenu.addEventListener("click", (event) => {
      const level = event.target instanceof HTMLElement ? Number(event.target.dataset["zoom"]) : NaN;
      if (level) this.zoom(level / this.view.scale);
    });
    window.addEventListener("click", () => {
      dom.zoomMenu.hidden = true;
    });
    dom.expand.addEventListener("click", () => void this.toggleFull());
    dom.compare.addEventListener("pointerdown", () => document.body.classList.add("peek"));
    for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) {
      dom.compare.addEventListener(type, () => document.body.classList.remove("peek"));
    }
    dom.size.addEventListener("input", () => {
      const of = this.selected?.size;
      if (of) this.sizes[of].size = Number(dom.size.value);
      this.chrome();
      this.ringAt(null);
      this.ringTimer = window.setTimeout(() => this.hideRing(), 900);
    });
    dom.overlay.addEventListener("input", () => {
      dom.frame.style.setProperty("--overlay", String(Number(dom.overlay.value) / 100));
      dom.overlayValue.textContent = dom.overlay.value;
    });
    dom.reference.addEventListener("input", () => {
      dom.frame.style.setProperty("--reference", String(Number(dom.reference.value) / 100));
      dom.referenceValue.textContent = dom.reference.value;
    });
    dom.addRegion.addEventListener("click", () => this.addRegion());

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
    dom.frame.addEventListener("contextmenu", (event) => event.preventDefault()); // the right button erases
    dom.frame.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return; // a plain wheel scrolls the chat
      event.preventDefault();
      this.show(zoomAt(this.view, event.deltaY < 0 ? 1.2 : 1 / 1.2, this.place(event).frame, this.frameSize()));
    }, { passive: false });
    dom.frame.addEventListener("dragover", (event) => event.preventDefault());
    dom.frame.addEventListener("drop", (event) => {
      event.preventDefault();
      this.trace(event.dataTransfer?.files);
    });
    window.addEventListener("paste", (event) => {
      if (this.trace(event.clipboardData?.files)) event.preventDefault();
    });

    window.addEventListener("keydown", (event) => this.key(event));
    window.addEventListener("keyup", (event) => {
      if (event.code !== "Space" || !this.spaceHeld) return;
      event.preventDefault();
      this.setSpace(false);
    });
    window.addEventListener("blur", () => this.setSpace(false));

    new ResizeObserver(() => {
      this.layout();
      this.host.notifySize({
        width: Math.ceil(document.documentElement.scrollWidth),
        height: Math.ceil(this.taker?.height ?? document.documentElement.scrollHeight),
      });
    }).observe(document.body);
  }

  private select(entry: ToolEntry): void {
    this.selected = entry;
    this.chrome();
  }

  private key(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement && event.target.type !== "range") return; // a name being typed
    const command = event.ctrlKey || event.metaKey;
    const letter = event.key.toLowerCase();
    if (command && letter === "z") {
      event.preventDefault();
      if (event.shiftKey) this.document.redo();
      else this.document.undo();
    } else if (command && letter === "y") {
      event.preventDefault();
      this.document.redo();
    } else if (command) {
      return;
    } else if (event.code === "Space" && this.hovering) {
      event.preventDefault(); // not a press of whichever button has the focus
      this.setSpace(true);
    } else if (event.key === "Alt" && this.hovering) {
      event.preventDefault(); // the browser would move the focus to its menu
    } else if (event.key === "[" || event.key === "]") {
      const { size } = this.dom;
      if (!this.selected?.size) return;
      const step = Math.max(1, Math.round((Number(size.max) - Number(size.min)) / 20));
      size.value = String(Number(size.value) + (event.key === "]" ? step : -step));
      size.dispatchEvent(new Event("input"));
    } else if (!event.altKey) {
      const entry = this.tools.find((candidate) => candidate.key === letter);
      if (entry) this.select(entry);
    }
  }

  private setSpace(held: boolean): void {
    this.spaceHeld = held;
    this.dom.frame.classList.toggle("moving", held || this.selected?.tool.cursor === "grab");
    if (held) this.hideRing();
  }

  private colorOf = (layer: Layer): string =>
    this.config?.mode === "sketch" ? INK : (PALETTE[layer.color % PALETTE.length] as string);

  private layer(): Layer | undefined {
    return this.document.layers.find((layer) => layer.id === this.layerId);
  }

  private painted(): (index: number) => boolean {
    const layer = this.layer();
    if (!layer || !this.renderer) return () => false;
    const { data } = this.renderer.pixels(layer, this.colorOf(layer));
    return (index) => (data[index * 4 + 3] as number) >= 128;
  }

  private addRegion(): void {
    const layers = this.document.layers;
    const max = this.config?.regions?.max ?? 1;
    if (layers.length >= max) return;
    const color = PALETTE.findIndex((_, index) => !layers.some((layer) => layer.color === index));
    let number = layers.length + 1;
    while (layers.some((layer) => layer.name === `Region ${number}`)) number++;
    this.layerId = this.document.addLayer(`Region ${number}`, Math.max(0, color));
    this.chrome();
  }

  /** The paint canvas follows the document and the mark in progress. */
  private paint(): void {
    this.renderer?.render(
      this.document.layers, this.colorOf, this.hidden,
      this.draft ? { layer: this.layerId, mark: this.draft } : null,
    );
  }

  /** Everything that follows the document: the paint, its outline, the buttons. */
  private refresh(): void {
    const { dom } = this;
    const layers = this.document.layers;
    if (!layers.some((layer) => layer.id === this.layerId)) this.layerId = layers[layers.length - 1]?.id ?? 0;
    for (const id of this.hidden) if (!layers.some((layer) => layer.id === id)) this.hidden.delete(id);
    this.paint();
    this.trim();
    dom.undo.disabled = !this.document.canUndo;
    dom.redo.disabled = !this.document.canRedo;
    dom.clear.disabled = this.document.isEmpty;
    if (!this.document.isEmpty && !dom.status.classList.contains("error")) dom.status.classList.add("quiet");
    this.chrome();
  }

  /** The line around the paint, and how much of the picture is marked. */
  private trim(): void {
    const config = this.config;
    if (!config || !this.outline) return;
    const nothing = this.document.layers.every((layer) => layer.marks.length === 0 || this.hidden.has(layer.id));
    const shown = this.frameSize().width * this.view.scale;
    this.outline.update(nothing, shown > 0 ? config.width / shown : 1);
    // Counted on a small copy: near enough for a percentage, and quick.
    const small = document.createElement("canvas");
    small.width = 96;
    small.height = Math.max(1, Math.round((96 * config.height) / config.width));
    const ctx = small.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(this.dom.paint, 0, 0, small.width, small.height);
    const { data } = ctx.getImageData(0, 0, small.width, small.height);
    let marked = 0;
    for (let index = 3; index < data.length; index += 4) if ((data[index] as number) >= 128) marked++;
    const share = (100 * marked) / (small.width * small.height);
    this.dom.coverage.textContent = `${share > 0 && share < 1 ? "<1" : Math.round(share)}% marked`;
  }

  /** Buttons and panels that follow the selected tool, the layer and the view. */
  private chrome(): void {
    const { dom } = this;
    const entry = this.selected;
    for (const button of dom.rail.querySelectorAll<HTMLElement>("[data-tool]")) {
      button.setAttribute("aria-pressed", String(button.dataset["tool"] === entry?.id));
    }
    dom.toolName.textContent = entry?.label ?? "";
    dom.toolTip.textContent = (entry && TIPS[entry.id]) ?? "";
    const sized = entry?.size ? this.sizes[entry.size] : null;
    dom.sizing.hidden = dom.preview.hidden = !sized;
    if (sized) {
      dom.size.min = String(sized.min);
      dom.size.max = String(sized.max);
      dom.size.value = dom.sizeValue.textContent = String(sized.size);
    }
    const layer = this.layer();
    dom.dot.style.background = layer ? this.colorOf(layer) : INK;
    dom.dot.style.opacity = entry?.tool.erases ? "0.35" : "1";
    dom.frame.classList.toggle("moving", this.spaceHeld || entry?.tool.cursor === "grab");
    this.scaled();
    this.regionList.show(this.document.layers, this.layerId, this.hidden, this.colorOf);
    dom.addRegion.hidden = this.document.layers.length >= (this.config?.regions?.max ?? 1);
  }

  /** What follows the size the picture is shown at: the zoom level and the brush's preview. */
  private scaled(): void {
    const { dom } = this;
    const of = this.selected?.size;
    const across = clamp((of ? this.sizes[of].size : 1) * this.perScreen(), 3, 68);
    dom.dot.style.width = dom.dot.style.height = `${across}px`;
    dom.zoomOut.disabled = this.view.scale <= 1;
    dom.zoomLevel.textContent = `${Math.round(this.view.scale * 100)}%`;
  }

  // ---- Pointers ----------------------------------------------------------------

  private pointerDown(event: PointerEvent): void {
    if (!this.config) return;
    event.preventDefault();
    if (event.pointerType !== "mouse") this.dom.done.hidden = false; // drawn by hand on a screen that also has a mouse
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
    if (this.active || !this.selected || !this.mover) return;
    const tool = this.spaceHeld || event.button === 1 ? this.mover.tool : this.selected.tool;
    const erase = event.altKey || event.button === 2;
    if (tool.cursor !== "grab" && this.hidden.delete(this.layerId)) this.refresh(); // paint where it shows
    this.dom.frame.setPointerCapture(event.pointerId);
    this.active = { tool, pointer: event.pointerId, erase };
    tool.down(place, this.held(event), this.context);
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
      this.active.tool.move(place, this.held(event), this.context);
      this.ring(this.active.tool, place);
    } else if (!this.active && event.pointerType !== "touch" && this.selected && this.mover) {
      this.ring(this.spaceHeld ? this.mover.tool : this.selected.tool, place);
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
    if (this.away) this.left(); // a stroke that ended outside the page
    active.tool.up(this.context, cancelled);
  }

  private held(event: PointerEvent): Modifiers {
    return { erase: this.active?.erase ?? false, straight: event.shiftKey };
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

  /** How many screen pixels one canvas pixel takes, zoom included. */
  private perScreen(): number {
    const width = this.dom.paint.width;
    return width > 0 ? (this.frameSize().width / width) * this.view.scale : 1;
  }

  // ---- View: size, zoom, the ring, the whole window ------------------------------

  /** Sizes the picture to its stage: as wide as there is room, never taller than fits. */
  private layout(): void {
    const config = this.config;
    if (!config) return;
    const { stage, frame } = this.dom;
    const full = this.mode === "fullscreen";
    if (full) stage.style.minHeight = "";
    const width = Math.max(40, stage.clientWidth - MARGIN * 2);
    const height = full ? Math.max(40, stage.clientHeight - MARGIN * 2) : INLINE_HEIGHT;
    // In the chat the picture is not blown up past its own size; with the window to itself it is.
    const scale = Math.min(width / config.width, height / config.height, full ? Infinity : 1);
    frame.style.width = `${config.width * scale}px`;
    frame.style.height = `${config.height * scale}px`;
    // At least as tall as the picture; taller when the panel beside it is.
    if (!full) stage.style.minHeight = `${Math.ceil(config.height * scale) + MARGIN * 2}px`;
    this.show(settle(this.view, this.frameSize()));
  }

  private zoom(factor: number): void {
    const frame = this.frameSize();
    this.show(zoomAt(this.view, factor, { x: frame.width / 2, y: frame.height / 2 }, frame));
  }

  private show(view: View): void {
    const zoomed = view.scale !== this.view.scale;
    this.view = view;
    this.dom.world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    this.scaled();
    if (zoomed) this.trim();
  }

  private ring(tool: Tool, place: PointerPlace): void {
    if (tool.cursor !== "ring") this.hideRing();
    else this.ringAt(place.frame, tool.erases ? "eraser" : "brush");
    this.dom.frame.classList.toggle("moving", tool.cursor === "grab");
  }

  /** `at` is a place in the frame; without one the ring sits in the middle. */
  private ringAt(at: Point | null, of: SizedTool = this.selected?.size ?? "brush"): void {
    window.clearTimeout(this.ringTimer);
    if (this.selected?.tool.cursor !== "ring" && at === null) return;
    const frame = this.frameSize();
    const across = Math.max(4, this.sizes[of].size * this.perScreen());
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
      this.say(`Could not change the size: ${message(error)}`, "error");
    }
  }

  private shown(mode: DisplayMode): void {
    this.mode = mode;
    document.body.classList.toggle("full", mode === "fullscreen");
    this.dom.expand.setAttribute("aria-pressed", String(mode === "fullscreen"));
    this.layout();
  }

  /** `hint` gives way to the first mark; an `error` stays until something else is said. */
  private say(text: string, kind: "hint" | "note" | "error"): void {
    this.dom.status.textContent = text;
    this.dom.status.className = kind === "error" ? "error" : "";
  }
}
