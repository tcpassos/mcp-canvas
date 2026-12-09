// Puts the built page where the Python package reads it from.
import { copyFileSync, statSync } from "node:fs";

const from = new URL("../dist/index.html", import.meta.url);
const to = new URL("../python/mcp_canvas/canvas.html", import.meta.url);
copyFileSync(from, to);
console.log(`canvas.html: ${(statSync(to).size / 1024).toFixed(1)} KB`);
