import { HOST_VARIABLES, type Look } from "../host/look.js";

/**
 * Dresses the page like the chat program. With a theme it is light or dark as told;
 * without one the style sheet follows the system's preference. The chat program's own
 * colours, when it gives them, replace the page's on the bars around the picture.
 */
export function applyLook(root: HTMLElement, look: Look): void {
  if (look.theme) root.dataset["theme"] = look.theme;
  else delete root.dataset["theme"];
  for (const name of HOST_VARIABLES) {
    const value = look.variables?.[name];
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
}
