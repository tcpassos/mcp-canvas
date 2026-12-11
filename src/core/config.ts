import { cleanName } from "./mark.js";

/**
 * What a server tells the canvas to do when the user draws. It arrives with the result of the tool that
 * opened the page (see `findConfig`). `schema/config.schema.json` describes the same
 * thing for other languages.
 */
export interface CanvasConfig {
  readonly version: 1;
  /** `mask`: paint over a picture. `sketch`: draw on a blank sheet. */
  readonly mode: "mask" | "sketch";
  /** Size of the canvas in pixels. Strokes are reported in these pixels. */
  readonly width: number;
  readonly height: number;
  /** The picture the page opens with, to paint over (a mask) or to trace over (a sketch), sent with the config... */
  readonly image?: InlineImage;
  /** ...or a tool the page calls to get it (the first image block of its result). */
  readonly imageTool?: ToolCall;
  /** Called to save (on Done, or when the mouse goes back to the chat) with `arguments` plus the strokes as text. */
  readonly saveTool: ToolCall;
  /** Name of the argument the strokes go in. Default `strokes`. */
  readonly strokesArgument: string;
  /**
   * A resource of the server whose text is what was last saved for this sheet (empty
   * when nothing was). The page reads it as it opens, so the drawing is there again
   * when the chat program shows the page anew.
   */
  readonly strokesResource?: string;
  readonly labels: Labels;
  /** The tools offered, in the order of their buttons. */
  readonly tools: readonly ToolId[];
  readonly brush: BrushRange;
  /** Present when the user may paint several named regions (a mask only). */
  readonly regions?: Regions;
}

/**
 * What a server tells the page in picture mode, where the user does not draw: they
 * give a picture of their own (a file, a paste, a drop) and the server gets it.
 */
export interface PictureConfig {
  readonly version: 1;
  readonly mode: "picture";
  /** The picture is shrunk to fit inside these pixels, its shape kept. A smaller one is sent as it is. */
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** The picture the page opens with: the one already given, so the user sees it again. Sent with the config... */
  readonly image?: InlineImage;
  /** ...or a tool the page calls to get it (the first image block of its result, when it has one). */
  readonly imageTool?: ToolCall;
  /** Called as soon as a picture is given, with `arguments` plus the picture as `{ mimeType, data }`. */
  readonly saveTool: ToolCall;
  /** Name of the argument the picture goes in. Default `picture`. */
  readonly pictureArgument: string;
  /**
   * Where the page first sends the picture, as the body of a POST. The save tool is
   * called only when the request cannot be made at all.
   */
  readonly saveUrl?: string;
  readonly labels: Labels;
}

export const TOOL_IDS = ["brush", "eraser", "rect", "ellipse", "lasso", "fill", "move"] as const;
export type ToolId = (typeof TOOL_IDS)[number];

/** Most regions a canvas can have: one per colour of the palette. */
export const REGIONS_MAX = 6;

/** Brush width in canvas pixels: where the slider starts and how far it goes. */
export interface BrushRange {
  readonly size: number;
  readonly min: number;
  readonly max: number;
}

export interface Regions {
  /** How many regions there can be. */
  readonly max: number;
  /** The regions the canvas opens with. */
  readonly names: readonly string[];
}

/**
 * The config as a server writes it: what `parseConfig` accepts, with everything that
 * has a default left optional. `schema/config.schema.json` in another form.
 */
export interface CanvasConfigMessage {
  version: 1;
  mode: "mask" | "sketch";
  width: number;
  height: number;
  image?: InlineImage;
  imageTool?: { name: string; arguments?: Record<string, unknown> };
  saveTool: { name: string; arguments?: Record<string, unknown> };
  strokesArgument?: string;
  strokesResource?: string;
  labels?: Labels;
  /** Default: every tool that suits the mode. */
  tools?: ToolId[];
  /** Default: sized against the canvas. */
  brush?: { size?: number; min?: number; max?: number };
  /** Leave out for a single mask. `{}` lets the user add regions; `names` opens with these. */
  regions?: { max?: number; names?: string[] };
}

/** The picture mode's config as a server writes it: what `parsePictureConfig` accepts. */
export interface PictureConfigMessage {
  version: 1;
  mode: "picture";
  maxWidth: number;
  maxHeight: number;
  image?: InlineImage;
  imageTool?: { name: string; arguments?: Record<string, unknown> };
  saveTool: { name: string; arguments?: Record<string, unknown> };
  pictureArgument?: string;
  /** An https or http URL. */
  saveUrl?: string;
  labels?: Labels;
}

export interface InlineImage {
  readonly mimeType: string;
  /** Base64. */
  readonly data: string;
}

export interface ToolCall {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface Labels {
  /** Shown while the user draws, or until they give a picture. */
  readonly hint?: string;
  /** Shown after a save, unless the save tool answers with a `message`. */
  readonly saved?: string;
}

export class ConfigError extends Error {}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(source: Json, key: string, where: string): string {
  const value = source[key];
  if (typeof value !== "string" || !value) throw new ConfigError(`${where}.${key} must be text`);
  return value;
}

function side(source: Json, key: string): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 8192) {
    throw new ConfigError(`${key} must be a whole number from 1 to 8192`);
  }
  return value;
}

function toolCall(value: unknown, where: string): ToolCall {
  if (!isObject(value)) throw new ConfigError(`${where} must be an object`);
  const args = value["arguments"];
  if (args !== undefined && !isObject(args)) throw new ConfigError(`${where}.arguments must be an object`);
  return { name: text(value, "name", where), arguments: args ?? {} };
}

function tools(value: unknown, mode: "mask" | "sketch"): ToolId[] {
  if (value === undefined) return TOOL_IDS.filter((id) => mode === "mask" || id !== "lasso");
  if (!Array.isArray(value) || value.length === 0) throw new ConfigError("tools must be a list of tool names");
  const known: readonly string[] = TOOL_IDS;
  for (const id of value) {
    if (typeof id !== "string" || !known.includes(id)) {
      throw new ConfigError(`tools: ${String(id)} is not one of ${TOOL_IDS.join(", ")}`);
    }
  }
  if (!value.some((id) => id !== "move" && id !== "eraser")) throw new ConfigError("tools needs one that draws");
  return [...new Set(value as ToolId[])];
}

function brush(value: unknown, mode: "mask" | "sketch", width: number): BrushRange {
  if (value !== undefined && !isObject(value)) throw new ConfigError("brush must be an object");
  const given = (key: string): number | undefined => {
    const number = value?.[key];
    if (number === undefined) return undefined;
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > 2048) {
      throw new ConfigError(`brush.${key} must be a whole number from 1 to 2048`);
    }
    return number;
  };
  // Sized against the canvas, so the brush is as easy to use on a phone, where the
  // picture is shown small, as on a large screen. A sketch gets a thin pen.
  const [low, start, high] = mode === "mask" ? [width / 80, width / 12, width / 3] : [width / 400, width / 160, width / 16];
  // What is left out follows what is given, so one number alone is never a contradiction.
  const least = Math.min(given("size") ?? Infinity, given("max") ?? Infinity);
  const min = given("min") ?? Math.min(Math.max(1, Math.round(low)), least);
  const max = given("max") ?? Math.max(min, given("size") ?? 0, Math.round(high));
  const size = given("size") ?? Math.min(max, Math.max(min, Math.round(start), mode === "sketch" ? 2 : 1));
  if (min > max || size < min || size > max) throw new ConfigError("brush needs min <= size <= max");
  return { size, min, max };
}

function regions(value: unknown, mode: "mask" | "sketch"): Regions | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new ConfigError("regions must be an object");
  if (mode !== "mask") throw new ConfigError("regions are for a mask");
  const names = value["names"] ?? [];
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !cleanName(name))) {
    throw new ConfigError("regions.names must be a list of names");
  }
  const cleaned = (names as string[]).map(cleanName);
  if (new Set(cleaned).size !== cleaned.length) throw new ConfigError("regions.names must differ");
  const max = value["max"] ?? Math.max(cleaned.length, REGIONS_MAX - 1);
  if (typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > REGIONS_MAX) {
    throw new ConfigError(`regions.max must be a whole number from 1 to ${REGIONS_MAX}`);
  }
  if (cleaned.length > max) throw new ConfigError("regions.names has more names than regions.max");
  return { max, names: cleaned };
}

function inlineImage(value: unknown): InlineImage | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new ConfigError("image must be an object");
  return { mimeType: text(value, "mimeType", "image"), data: text(value, "data", "image") };
}

function labels(value: unknown): Labels {
  if (value !== undefined && !isObject(value)) throw new ConfigError("labels must be an object");
  const optional = (key: "hint" | "saved"): string | undefined => {
    const label = value?.[key];
    if (label !== undefined && typeof label !== "string") throw new ConfigError(`labels.${key} must be text`);
    return label;
  };
  const hint = optional("hint");
  const saved = optional("saved");
  return { ...(hint !== undefined ? { hint } : {}), ...(saved !== undefined ? { saved } : {}) };
}

/** Where a picture is posted: only a web address can be. */
function saveUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  let scheme = "";
  try {
    if (typeof value === "string") scheme = new URL(value).protocol;
  } catch {
    /* not a URL */
  }
  if (scheme !== "https:" && scheme !== "http:") throw new ConfigError("saveUrl must be an https or http URL");
  return value as string;
}

/** Whether a config a server sent asks for picture mode, which has a config of its own. */
export function isPictureConfig(value: unknown): boolean {
  return isObject(value) && value["mode"] === "picture";
}

/**
 * Checks a picture mode config a server sent. Throws `ConfigError` naming what is
 * wrong. What is only for drawing (`width`, `tools`, ...) is not read.
 */
export function parsePictureConfig(value: unknown): PictureConfig {
  if (!isObject(value)) throw new ConfigError("the canvas config must be an object");
  if (value["version"] !== 1) throw new ConfigError("version must be 1");
  if (value["mode"] !== "picture") throw new ConfigError("mode must be picture");
  const inline = inlineImage(value["image"]);
  const imageTool = value["imageTool"];
  const pictureArgument = value["pictureArgument"];
  if (pictureArgument !== undefined && (typeof pictureArgument !== "string" || !pictureArgument)) {
    throw new ConfigError("pictureArgument must be text");
  }
  const url = saveUrl(value["saveUrl"]);
  return {
    version: 1,
    mode: "picture",
    maxWidth: side(value, "maxWidth"),
    maxHeight: side(value, "maxHeight"),
    ...(inline ? { image: inline } : {}),
    ...(imageTool !== undefined ? { imageTool: toolCall(imageTool, "imageTool") } : {}),
    saveTool: toolCall(value["saveTool"], "saveTool"),
    pictureArgument: pictureArgument ?? "picture",
    ...(url !== undefined ? { saveUrl: url } : {}),
    labels: labels(value["labels"]),
  };
}

/**
 * Checks a config for drawing (a mask or a sketch) a server sent. Throws `ConfigError`
 * naming what is wrong. Picture mode has `parsePictureConfig`.
 */
export function parseConfig(value: unknown): CanvasConfig {
  if (!isObject(value)) throw new ConfigError("the canvas config must be an object");
  if (value["version"] !== 1) throw new ConfigError("version must be 1");
  const mode = value["mode"];
  if (mode !== "mask" && mode !== "sketch") throw new ConfigError("mode must be mask, sketch or picture");
  const imageTool = value["imageTool"];
  const strokesArgument = value["strokesArgument"];
  if (strokesArgument !== undefined && (typeof strokesArgument !== "string" || !strokesArgument)) {
    throw new ConfigError("strokesArgument must be text");
  }
  const strokesResource = value["strokesResource"];
  if (strokesResource !== undefined && (typeof strokesResource !== "string" || !strokesResource)) {
    throw new ConfigError("strokesResource must be text");
  }
  const inline = inlineImage(value["image"]);
  if (mode === "mask" && !inline && imageTool === undefined) {
    throw new ConfigError("a mask needs image or imageTool");
  }
  const width = side(value, "width");
  const several = regions(value["regions"], mode);
  return {
    version: 1,
    mode,
    width,
    height: side(value, "height"),
    ...(inline ? { image: inline } : {}),
    ...(imageTool !== undefined ? { imageTool: toolCall(imageTool, "imageTool") } : {}),
    saveTool: toolCall(value["saveTool"], "saveTool"),
    strokesArgument: strokesArgument ?? "strokes",
    ...(strokesResource !== undefined ? { strokesResource } : {}),
    labels: labels(value["labels"]),
    tools: tools(value["tools"], mode),
    brush: brush(value["brush"], mode, width),
    ...(several ? { regions: several } : {}),
  };
}

/** The key the config travels under, in `_meta` or in the tool's structured result. */
export const CONFIG_KEY = "mcp-canvas";

/**
 * Finds the config in a tool result. Chat programs differ in what they pass on to a
 * page, so three places are read, in order: `_meta["mcp-canvas"]`,
 * `structuredContent["mcp-canvas"]`, and a JSON text block with that key.
 */
export function findConfig(result: unknown): unknown {
  if (!isObject(result)) return undefined;
  const meta = result["_meta"];
  if (isObject(meta) && meta[CONFIG_KEY] !== undefined) return meta[CONFIG_KEY];
  const structured = result["structuredContent"];
  if (isObject(structured) && structured[CONFIG_KEY] !== undefined) return structured[CONFIG_KEY];
  const content = result["content"];
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isObject(block) || block["type"] !== "text" || typeof block["text"] !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(block["text"]);
        if (isObject(parsed) && parsed[CONFIG_KEY] !== undefined) return parsed[CONFIG_KEY];
      } catch {
        /* not JSON */
      }
    }
  }
  return undefined;
}
