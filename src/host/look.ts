/** How the chat program looks, as far as it says: the page dresses to match. */
export type Theme = "light" | "dark";

export interface Look {
  readonly theme?: Theme;
  /** The chat program's own colours and font, under the names MCP Apps gives them. */
  readonly variables?: Readonly<Record<string, string>>;
}

/** The style variables of a chat program that the page uses. The rest it derives. */
export const HOST_VARIABLES = [
  "--color-background-primary",
  "--color-text-primary",
  "--color-text-secondary",
  "--font-sans",
] as const;

/** A background without the text that goes on it, or the reverse, could not be read. */
const NEEDED = ["--color-background-primary", "--color-text-primary"] as const;

/** A CSS value that can only be a colour or a font list. */
const SAFE = /^[\w\s#%.,()'"/+-]{1,200}$/;

/**
 * What a host context (the answer to `ui/initialize`, or a change to it) says about
 * the look. A field the context does not mention is left out, so a change that only
 * carries the theme keeps the colours.
 */
export function readLook(context: unknown): Look {
  if (typeof context !== "object" || context === null) return {};
  const { theme, styles } = context as { theme?: unknown; styles?: { variables?: unknown } | null };
  const look: { theme?: Theme; variables?: Record<string, string> } = {};
  if (theme === "light" || theme === "dark") look.theme = theme;
  const given = styles?.variables;
  if (typeof given === "object" && given !== null) {
    const variables: Record<string, string> = {};
    for (const name of HOST_VARIABLES) {
      const value = (given as Record<string, unknown>)[name];
      if (typeof value === "string" && SAFE.test(value) && !/url\s*\(/i.test(value)) variables[name] = value.trim();
    }
    look.variables = NEEDED.every((name) => name in variables) ? variables : {};
  }
  return look;
}

/** A look with a change to it: what the change does not mention stays. */
export function mergeLook(current: Look, change: Look): Look {
  return { ...current, ...change };
}
