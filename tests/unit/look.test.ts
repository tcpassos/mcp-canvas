import { describe, expect, it } from "vitest";
import { mergeLook, readLook } from "../../src/host/look.js";

const colours = { "--color-background-primary": "light-dark(#ffffff, #30302e)", "--color-text-primary": "#faf9f5" };

describe("how the chat program looks", () => {
  it("reads the theme and the colours the page uses", () => {
    expect(readLook({ theme: "dark", styles: { variables: { ...colours, "--font-sans": "Inter, sans-serif", "--shadow-lg": "0 0 1px #000" } } }))
      .toEqual({ theme: "dark", variables: { ...colours, "--font-sans": "Inter, sans-serif" } });
  });

  it("says nothing about what the context does not mention", () => {
    expect(readLook({ displayMode: "inline" })).toEqual({});
    expect(readLook({ theme: "sepia" })).toEqual({});
    expect(readLook(null)).toEqual({});
  });

  it("takes no colours when the background or the text is missing", () => {
    expect(readLook({ styles: { variables: { "--color-background-primary": "#fff" } } })).toEqual({ variables: {} });
    expect(readLook({ styles: { variables: { "--color-text-primary": "#000", "--font-sans": "serif" } } })).toEqual({ variables: {} });
  });

  it.each([
    "url(https://example.com/x.png)",
    "#fff; background: red",
    "#fff } body { display: none",
    "x".repeat(201),
    "",
  ])("drops a value that is not a plain colour or font: %#", (value) => {
    expect(readLook({ styles: { variables: { ...colours, "--color-text-secondary": value } } }).variables).toEqual(colours);
    expect(readLook({ styles: { variables: { ...colours, "--color-background-primary": value } } }).variables).toEqual({});
  });

  it("keeps what a change does not carry", () => {
    const first = readLook({ theme: "dark", styles: { variables: colours } });
    expect(mergeLook(first, readLook({ theme: "light" }))).toEqual({ theme: "light", variables: colours });
    expect(mergeLook(first, readLook({ styles: { variables: {} } }))).toEqual({ theme: "dark", variables: {} });
  });
});
