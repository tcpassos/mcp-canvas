import { CONFIG_KEY, type CanvasConfigMessage, parseConfig, type ToolId } from "../core/config.js";

export interface CanvasConfigOptions {
  /** `mask`: paint over a picture. `sketch`: draw on a blank sheet. */
  mode: "mask" | "sketch";
  /** The canvas in pixels. The strokes come back in these pixels. */
  width: number;
  height: number;
  /** Called on Done with `saveArguments` plus the strokes as text. */
  saveTool: string;
  saveArguments?: Record<string, unknown>;
  /** The picture to paint over (a mask) or to trace over (a sketch): its bytes. They travel in `_meta`, which a chat program does not show the model. */
  image?: Uint8Array;
  imageMime?: string;
  /** A tool the page calls to get the picture, for chat programs that drop `_meta`. */
  imageTool?: string;
  imageArguments?: Record<string, unknown>;
  /** Name of the argument the strokes go in. Default `strokes`. */
  strokesArgument?: string;
  /** The URI of a resource whose text is what was last saved for this sheet: the page reads it as it opens. */
  strokesResource?: string;
  hint?: string;
  saved?: string;
  /** The tools offered, in the order of their buttons. Default: every tool that suits the mode. */
  tools?: ToolId[];
  /** Brush width in canvas pixels: where the slider starts and how far it goes. Default: sized against the canvas. */
  brush?: { size?: number; min?: number; max?: number };
  /**
   * Lets the user paint several named regions (a mask only): `{}` to let them add
   * regions, `names` to open with these, `max` for how many there can be. The save
   * tool then gets one line per region; read it with `drawRegions`.
   */
  regions?: { max?: number; names?: string[] };
}

/** A config for the page. A mask needs `image`, `imageTool`, or both. */
export function canvasConfig(options: CanvasConfigOptions): CanvasConfigMessage {
  const config: CanvasConfigMessage = {
    version: 1,
    mode: options.mode,
    width: options.width,
    height: options.height,
    saveTool: { name: options.saveTool, arguments: { ...options.saveArguments } },
  };
  if (options.strokesArgument !== undefined) config.strokesArgument = options.strokesArgument;
  if (options.strokesResource !== undefined) config.strokesResource = options.strokesResource;
  if (options.image) {
    config.image = {
      mimeType: options.imageMime ?? "image/jpeg",
      data: Buffer.from(options.image).toString("base64"),
    };
  }
  if (options.imageTool) config.imageTool = { name: options.imageTool, arguments: { ...options.imageArguments } };
  if (options.hint || options.saved) {
    config.labels = {
      ...(options.hint ? { hint: options.hint } : {}),
      ...(options.saved ? { saved: options.saved } : {}),
    };
  }
  if (options.tools) config.tools = [...options.tools];
  if (options.brush) config.brush = { ...options.brush };
  if (options.regions) config.regions = { ...options.regions };
  parseConfig(config); // the page would refuse it for the same reasons
  return config;
}

/**
 * The two halves of the answer of the tool that opens the page: the JSON text of its
 * result and its `_meta`.
 *
 * The whole config, picture included, goes in `_meta`. The text carries the config
 * without the picture, for a chat program that does not pass `_meta` on; such a page
 * then gets the picture through `imageTool`. `told` is added to the text for the
 * language model to read (a `message`, an id).
 */
export function toolResult(
  config: CanvasConfigMessage,
  told: Record<string, unknown> = {},
): { text: string; meta: Record<string, unknown> } {
  const { image: _picture, ...light } = config;
  return { text: JSON.stringify({ ...told, [CONFIG_KEY]: light }), meta: { [CONFIG_KEY]: config } };
}
