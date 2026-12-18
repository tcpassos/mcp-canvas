import type { InlineImage, PictureConfig } from "../core/config.js";
import { fitInside } from "../core/geometry.js";
import { type Host, message, NotSent, notSentText, payload } from "../host/host.js";
import type { Dom } from "./dom.js";

/** The kinds of file that are taken, and the largest one that is read. */
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const FILE_MAX_BYTES = 40 * 1024 * 1024;
/** A picture with nothing transparent in it is sent as a JPEG of this quality. */
const JPEG_QUALITY = 0.9;
/** How long a picture waits for the save of the one before it. */
const SAVE_WAIT_MS = 20000;

/**
 * Picture mode: the user gives a picture of their own (a file, a paste, a drop), the
 * page shrinks it and hands it to the server. There is nothing to draw with, and no
 * Done: a picture is saved as soon as it is given, and another one replaces it.
 */
export class PictureTaker {
  /** How many pictures were given. A later one takes over from the one before it. */
  private turn = 0;
  /** The save on its way, so that the next one starts after it. */
  private sending: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: Host,
    private readonly dom: Dom,
    private readonly config: PictureConfig,
    private readonly say: (text: string, kind: "hint" | "note" | "error") => void,
  ) {}

  /**
   * Shows the page. `stored` is the picture given before, when the server has one:
   * it is only shown, so the user sees it when the page is opened again.
   */
  open(stored: Promise<InlineImage | null>): void {
    const { dom } = this;
    dom.choose.addEventListener("click", () => dom.file.click());
    dom.file.addEventListener("change", () => {
      this.give(dom.file.files);
      dom.file.value = ""; // so the same file can be chosen again
    });
    window.addEventListener("paste", (event) => {
      if (this.give(event.clipboardData?.files)) event.preventDefault();
    });
    window.addEventListener("dragover", (event) => {
      event.preventDefault(); // or the browser would open the file in place of the page
      dom.give.classList.add("over");
    });
    window.addEventListener("dragleave", () => dom.give.classList.remove("over"));
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      dom.give.classList.remove("over");
      this.give(event.dataTransfer?.files);
    });
    dom.give.append(dom.status);
    dom.give.hidden = false;
    this.say(this.config.labels.hint ?? "Choose a picture, or paste or drop one here.", "hint");
    void stored.then(async (picture) => {
      if (!picture || this.turn > 0) return; // one given meanwhile is newer than the stored one
      await this.show(`data:${picture.mimeType};base64,${picture.data}`);
      if (this.turn === 0) this.say("This is the picture you gave. Another one replaces it.", "hint");
    }).catch(() => undefined); // a stored picture that cannot be shown is left out
  }

  /** How tall the page is. It starts lower than a frame usually is, so the frame can shrink to it. */
  get height(): number {
    return this.dom.give.offsetHeight;
  }

  /** Takes the first picture among `files`. False when there is no file at all. */
  private give(files: FileList | undefined | null): boolean {
    const all = [...(files ?? [])];
    const file = all.find((candidate) => TYPES.includes(candidate.type)) ?? all[0];
    if (!file) return false;
    void this.take(file);
    return true;
  }

  private async take(file: File): Promise<void> {
    if (!TYPES.includes(file.type)) {
      this.say("That is not a picture: give a PNG, JPEG or WebP file.", "error");
      return;
    }
    if (file.size > FILE_MAX_BYTES) {
      this.say("That file is too large: 40 MB at most.", "error");
      return;
    }
    const turn = ++this.turn;
    try {
      const picture = await this.shrink(file);
      if (turn !== this.turn) return;
      await this.show(picture);
      if (turn !== this.turn) return;
      this.say("Saving…", "note");
      // One save at a time, so the server ends with the last picture given. A save that
      // is never answered does not hold the next one for ever.
      const earlier = this.sending;
      const slow = new Promise<void>((resolve) => window.setTimeout(resolve, SAVE_WAIT_MS));
      this.sending = Promise.race([earlier, slow]).then(() => this.save(picture, turn));
    } catch (error) {
      if (turn === this.turn) this.say(`Could not read that picture: ${message(error)}`, "error");
    }
  }

  /**
   * The picture as it is sent, as a `data:` URL: turned the way its EXIF says and
   * shrunk to fit the config's size, never enlarged. A PNG when any of it is
   * transparent, so nothing of it is lost; a JPEG otherwise, which is much smaller.
   */
  private async shrink(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const size = fitInside(bitmap, { width: this.config.maxWidth, height: this.config.maxHeight });
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("the browser gave no canvas");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    // A JPEG file has nothing transparent in it, so there is nothing to look for.
    const { data } = file.type === "image/jpeg" ? { data: [] } : ctx.getImageData(0, 0, size.width, size.height);
    let clear = false;
    for (let index = 3; index < data.length && !clear; index += 4) clear = (data[index] as number) < 255;
    const type = clear ? "image/png" : "image/jpeg";
    const picture = canvas.toDataURL(type, JPEG_QUALITY);
    if (!picture.startsWith(`data:${type};base64,`)) throw new Error("the browser could not make a file of it");
    return picture;
  }

  private async show(source: string): Promise<void> {
    const { dom } = this;
    dom.given.src = source;
    await dom.given.decode();
    dom.given.hidden = false;
    dom.choose.textContent = "Choose another";
  }

  /** Sends the picture and says how it went, unless a later picture has taken over. */
  private async save(picture: string, turn: number): Promise<void> {
    if (turn !== this.turn) return;
    try {
      const mimeType = picture.slice("data:".length, picture.indexOf(";"));
      const answer = await this.send({ mimeType, data: picture.slice(picture.indexOf(",") + 1) });
      if (typeof answer["error"] === "string") throw new Error(answer["error"]);
      const told = typeof answer["message"] === "string" ? answer["message"] : undefined;
      if (turn === this.turn) this.say(told ?? this.config.labels.saved ?? "Saved. Now say in the chat what to do with it.", "note");
    } catch (error) {
      if (turn === this.turn) this.say(error instanceof NotSent ? notSentText(error) : `Could not save: ${message(error)}`, "error");
    }
  }

  /**
   * Hands the picture to the server: its bytes to `saveUrl` when the config has one,
   * and to the save tool when it has none or the request could not be made at all
   * (the chat program does not let the page connect there, or the network failed).
   * An answer from `saveUrl`, good or bad, is final.
   */
  private async send(picture: InlineImage): Promise<Record<string, unknown>> {
    const { config } = this;
    const response = config.saveUrl === undefined ? undefined : await fetch(config.saveUrl, {
      method: "POST",
      headers: { "Content-Type": picture.mimeType },
      body: Uint8Array.from(atob(picture.data), (char) => char.charCodeAt(0)),
    }).catch(() => undefined);
    if (!response) {
      return payload(await this.host.callTool(config.saveTool.name, {
        ...config.saveTool.arguments,
        [config.pictureArgument]: picture,
      }).catch((error: unknown) => {
        throw new NotSent(message(error));
      }));
    }
    const body: unknown = await response.json().catch(() => undefined);
    const answer = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
    if (!response.ok && typeof answer["error"] !== "string") throw new Error(`the server answered ${response.status}`);
    return answer;
  }
}
