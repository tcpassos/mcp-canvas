import { cleanName, type Layer, NAME_MAX_CHARS } from "../core/mark.js";
import { icon } from "./icons.js";

export interface RegionActions {
  select(id: number): void;
  /** Shows or hides a region while the user works. It is saved either way. */
  toggle(id: number): void;
  remove(id: number): void;
  rename(id: number, name: string): void;
}

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The list of regions in the side panel: pick one, rename it, hide it, delete it. */
export class RegionList {
  constructor(private readonly root: HTMLElement, private readonly actions: RegionActions) {
    root.addEventListener("click", (event) => this.click(event));
    root.addEventListener("dblclick", (event) => this.edit(event));
  }

  show(layers: readonly Layer[], active: number, hidden: ReadonlySet<number>, colorOf: (layer: Layer) => string): void {
    if (this.root.querySelector("input")) return; // a name is being typed; leave it alone
    this.root.innerHTML = layers.map((layer) => {
      const off = hidden.has(layer.id);
      return `<div class="region${layer.id === active ? " on" : ""}${off ? " off" : ""}" data-id="${layer.id}" title="Double-click to rename">`
        + `<i style="background:${colorOf(layer)}"></i><span>${escape(layer.name)}</span>`
        + `<button class="mini eye" data-act="toggle" aria-label="${off ? "Show" : "Hide"} ${escape(layer.name)}">${icon(off ? "eyeOff" : "eye")}</button>`
        + (layers.length > 1 ? `<button class="mini bin" data-act="remove" aria-label="Delete ${escape(layer.name)}">${icon("bin")}</button>` : "")
        + "</div>";
    }).join("");
  }

  private row(event: Event): { id: number; row: HTMLElement; act: string | undefined } | null {
    const target = event.target instanceof Element ? event.target : null;
    const row = target?.closest<HTMLElement>("[data-id]");
    if (!row || target instanceof HTMLInputElement) return null;
    return { id: Number(row.dataset["id"]), row, act: target?.closest<HTMLElement>("[data-act]")?.dataset["act"] };
  }

  private click(event: Event): void {
    const hit = this.row(event);
    if (!hit) return;
    if (hit.act === "toggle") this.actions.toggle(hit.id);
    else if (hit.act === "remove") this.actions.remove(hit.id);
    else if (!hit.row.classList.contains("on")) this.actions.select(hit.id);
  }

  private edit(event: Event): void {
    const hit = this.row(event);
    const label = hit?.row.querySelector("span");
    if (!hit || hit.act || !label) return;
    const input = document.createElement("input");
    input.value = label.textContent ?? "";
    input.maxLength = NAME_MAX_CHARS;
    label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      const name = cleanName(input.value);
      input.replaceWith(label);
      if (keep && name) this.actions.rename(hit.id, name);
    };
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("keydown", (key) => {
      key.stopPropagation();
      if (key.key === "Enter") finish(true);
      else if (key.key === "Escape") finish(false);
    });
  }
}
