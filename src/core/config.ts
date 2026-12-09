/**
 * What a server tells the canvas to do. It arrives with the result of the tool that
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
  /** The picture to paint over, sent with the config... */
  readonly image?: InlineImage;
  /** ...or a tool the page calls to get it (the first image block of its result). */
  readonly imageTool?: ToolCall;
  /** Called on Done with `arguments` plus the strokes as text. */
  readonly saveTool: ToolCall;
  /** Name of the argument the strokes go in. Default `strokes`. */
  readonly strokesArgument: string;
  readonly labels: Labels;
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
  /** Shown while the user draws. */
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

/** Checks a config a server sent. Throws `ConfigError` naming what is wrong. */
export function parseConfig(value: unknown): CanvasConfig {
  if (!isObject(value)) throw new ConfigError("the canvas config must be an object");
  if (value["version"] !== 1) throw new ConfigError("version must be 1");
  const mode = value["mode"];
  if (mode !== "mask" && mode !== "sketch") throw new ConfigError("mode must be mask or sketch");
  const image = value["image"];
  const imageTool = value["imageTool"];
  const labels = value["labels"];
  if (labels !== undefined && !isObject(labels)) throw new ConfigError("labels must be an object");
  const strokesArgument = value["strokesArgument"];
  if (strokesArgument !== undefined && (typeof strokesArgument !== "string" || !strokesArgument)) {
    throw new ConfigError("strokesArgument must be text");
  }
  const optional = (key: "hint" | "saved"): string | undefined => {
    const label = labels?.[key];
    if (label !== undefined && typeof label !== "string") throw new ConfigError(`labels.${key} must be text`);
    return label;
  };
  const hint = optional("hint");
  const saved = optional("saved");
  let inline: InlineImage | undefined;
  if (image !== undefined) {
    if (!isObject(image)) throw new ConfigError("image must be an object");
    inline = { mimeType: text(image, "mimeType", "image"), data: text(image, "data", "image") };
  }
  if (mode === "mask" && !inline && imageTool === undefined) {
    throw new ConfigError("a mask needs image or imageTool");
  }
  return {
    version: 1,
    mode,
    width: side(value, "width"),
    height: side(value, "height"),
    ...(inline ? { image: inline } : {}),
    ...(imageTool !== undefined ? { imageTool: toolCall(imageTool, "imageTool") } : {}),
    saveTool: toolCall(value["saveTool"], "saveTool"),
    strokesArgument: strokesArgument ?? "strokes",
    labels: { ...(hint !== undefined ? { hint } : {}), ...(saved !== undefined ? { saved } : {}) },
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
