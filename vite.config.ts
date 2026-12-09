import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { viteSingleFile } from "vite-plugin-singlefile";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

// One self-contained HTML file: a chat program shows the page with no network.
export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [viteSingleFile()],
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
