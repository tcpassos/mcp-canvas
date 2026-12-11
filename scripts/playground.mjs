// Builds dist/playground.html: the canvas page framed by a stand-in chat program, to
// try the editor in a browser with no server and no chat. Open the file and paint.
import { readFileSync, writeFileSync } from "node:fs";

const page = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mcp-canvas playground</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 16px; background: #f3f4f6; color: #111827; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  p { margin: 0 0 12px; color: #4b5563; }
  .controls { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 12px; }
  .chat { max-width: 1000px; background: #fff; border: 1px solid #d1d5db; border-radius: 10px; padding: 8px; }
  #app { width: 100%; height: 200px; border: 0; display: block; }
  #app.fullscreen { position: fixed; inset: 0; width: 100vw; height: 100vh !important; background: #151517; z-index: 10; }
  .out { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 16px; }
  .out > div { flex: 1 1 320px; min-width: 0; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; margin: 0 0 6px; }
  pre { margin: 0; padding: 10px; background: #111827; color: #e5e7eb; border-radius: 8px; white-space: pre-wrap;
        word-break: break-all; max-height: 260px; overflow: auto; font-size: 12px; }
  #result { max-width: 100%; border-radius: 8px; border: 1px solid #d1d5db; background: #000; }
  #result.picture { background: repeating-conic-gradient(#fff 0 25%, #ddd 0 50%) 0 0 / 16px 16px; }
</style>
</head>
<body>
<h1>mcp-canvas playground</h1>
<p>The page as a chat program would show it, with this file playing the chat program and the server.
   Nothing leaves your browser.</p>
<div class="controls">
  <label>Mode <select id="mode"><option value="mask">mask (paint over a picture)</option><option value="sketch">sketch (blank sheet)</option><option value="picture">picture (give one of your own)</option></select></label>
  <label>Picture <input id="file" type="file" accept="image/*"></label>
  <label><input id="regions" type="checkbox"> several regions</label>
  <label>Chat <select id="look"><option value="">says nothing about its look</option><option value="light">light</option><option value="dark">dark</option><option value="own">dark, and gives its colours</option></select></label>
  <label><input id="full" type="checkbox" checked> the chat offers the whole window</label>
  <label><input id="meta" type="checkbox" checked> the chat passes <code>_meta</code> to the page</label>
  <button id="reload">Open again</button>
</div>
<div class="chat"><iframe id="app" title="canvas"></iframe></div>
<div class="out">
  <div><h2>What the save tool received</h2><pre id="saved">Press Done in the canvas, or give a picture.</pre></div>
  <div><h2>What was drawn, as the server draws it, or the picture it got</h2><canvas id="result" width="1" height="1"></canvas></div>
  <div><h2>Messages from the page</h2><pre id="log"></pre></div>
</div>
<script>
const PAGE = ${JSON.stringify(page).replaceAll("</", "<\\/")};
const $ = (id) => document.getElementById(id);
const frame = $("app");
let picture = null;   // { mimeType, data, width, height }
let imageId = "a1";   // a picture the user drops is another sheet, with its own drawing
let config = null;
const savedStrokes = {};  // what each sheet last saved: the page reads it back, as from a server
let given = null;         // the picture given in picture mode, { mimeType, data }: shown again when the page is opened again
let mode = "inline";

function sample() {
  const c = document.createElement("canvas"); c.width = 768; c.height = 576;
  const g = c.getContext("2d");
  const sky = g.createLinearGradient(0, 0, 0, 576); sky.addColorStop(0, "#7dd3fc"); sky.addColorStop(1, "#fde68a");
  g.fillStyle = sky; g.fillRect(0, 0, 768, 576);
  g.fillStyle = "#16a34a"; g.beginPath(); g.moveTo(0, 576); g.lineTo(0, 420); g.quadraticCurveTo(384, 300, 768, 440); g.lineTo(768, 576); g.fill();
  g.fillStyle = "#fef08a"; g.beginPath(); g.arc(600, 130, 60, 0, 7); g.fill();
  g.fillStyle = "#7c2d12"; g.fillRect(330, 300, 30, 130);
  g.fillStyle = "#15803d"; g.beginPath(); g.arc(345, 270, 80, 0, 7); g.fill();
  return { mimeType: "image/jpeg", data: c.toDataURL("image/jpeg", .9).split(",")[1], width: 768, height: 576 };
}

function shrink(img) {
  const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { mimeType: "image/jpeg", data: c.toDataURL("image/jpeg", .88).split(",")[1], width: c.width, height: c.height };
}

function open() {
  picture ??= sample();
  mode = "inline"; frame.className = ""; $("log").textContent = "";
  const sketch = $("mode").value === "sketch";
  config = $("mode").value === "picture"
    ? { version: 1, mode: "picture", maxWidth: 1024, maxHeight: 1024,
        imageTool: { name: "given_picture", arguments: { picture_id: "p1" } },
        saveTool: { name: "save_picture", arguments: { picture_id: "p1" } } }
    : sketch
    ? { version: 1, mode: "sketch", width: 768, height: 768, saveTool: { name: "save_sketch", arguments: { sketch_id: "s1" } },
        strokesResource: "playground://strokes/s1" }
    : { version: 1, mode: "mask", width: picture.width, height: picture.height,
        image: { mimeType: picture.mimeType, data: picture.data },
        imageTool: { name: "canvas_image", arguments: { image_id: imageId } },
        saveTool: { name: "save_mask", arguments: { image_id: imageId } },
        strokesResource: "playground://strokes/" + imageId,
        ...($("regions").checked ? { regions: {} } : {}) };
  frame.srcdoc = PAGE;
}

function toolResult() {
  const { image, ...light } = config;
  const result = { content: [{ type: "text", text: JSON.stringify({ "mcp-canvas": light }) }] };
  if ($("meta").checked) result._meta = { "mcp-canvas": config };
  return result;
}

// The same drawing a server does (python/mcp_canvas/strokes.py, src/server/strokes.ts):
// each region on a sheet of its own, then all of them on one picture.
function draw(text) {
  const c = $("result"); c.width = config.width; c.height = config.height; c.className = "";
  const g = c.getContext("2d");
  const sketch = config.mode === "sketch";
  g.fillStyle = sketch ? "#fff" : "#000"; g.fillRect(0, 0, c.width, c.height);
  const lines = text.split("\\n").filter(Boolean);
  const named = lines.some((line) => line.includes("="));
  for (const line of lines) {
    const sheet = document.createElement("canvas"); sheet.width = c.width; sheet.height = c.height;
    const s = sheet.getContext("2d");
    s.lineCap = s.lineJoin = "round";
    s.strokeStyle = s.fillStyle = sketch ? "#000" : "#fff";   // mask: white paint; sketch: dark pen
    for (const mark of (named ? line.slice(line.indexOf("=") + 1) : line).split(";")) {
      if (mark === "i") { s.globalCompositeOperation = "xor"; s.fillRect(0, 0, c.width, c.height); continue; }
      const [head, rest] = mark.split(":");
      s.globalCompositeOperation = head.endsWith("e") ? "destination-out" : "source-over";
      s.beginPath();
      if (head.startsWith("a")) {
        for (const ring of rest.split("|")) {
          ring.split(" ").map((p) => p.split(",").map(Number)).forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
          s.closePath();
        }
        s.fill("evenodd"); s.lineWidth = 1.5; s.stroke();
      } else {
        const points = rest.split(" ").map((p) => p.split(",").map(Number));
        s.lineWidth = parseInt(head, 10);
        if (points.length === 1) { s.arc(points[0][0], points[0][1], s.lineWidth / 2, 0, 7); s.fill(); }
        else { points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.stroke(); }
      }
    }
    g.drawImage(sheet, 0, 0);
  }
}

// The picture the save tool got in picture mode, as a server would open it.
function showPicture(picture) {
  const img = new Image();
  img.onload = () => {
    const c = $("result"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.className = "picture";
    c.getContext("2d").drawImage(img, 0, 0);
  };
  img.src = "data:" + picture.mimeType + ";base64," + picture.data;
}

const send = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
// What the stand-in chat says about its look, and the chat itself dressed the same way.
const OWN = { "--color-background-primary": "light-dark(#ffffff, #30302e)", "--color-text-primary": "light-dark(#141413, #faf9f5)",
              "--color-text-secondary": "light-dark(#5e5d59, #c2c0b6)", "--font-sans": "Georgia, serif" };
function look() {
  const value = $("look").value;
  const dark = value === "dark" || value === "own";
  const chat = document.querySelector(".chat");
  chat.style.background = value === "own" ? "#30302e" : dark ? "#1e1f22" : "#fff";
  chat.style.borderColor = dark ? "#3a3b40" : "#d1d5db";
  if (!value) return {};
  return { theme: dark ? "dark" : "light", styles: { variables: value === "own" ? OWN : {} } };
}
$("look").addEventListener("change", () => send({ method: "ui/notifications/host-context-changed", params: { styles: { variables: {} }, ...look() } }));
window.addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return;
  const msg = event.data;
  if (!msg || !msg.method) return;
  if (msg.method !== "ui/notifications/size-changed") {
    $("log").textContent += msg.method + (msg.params && msg.params.name ? "  " + msg.params.name : "") + "\\n";
  }
  const answer = (result) => send({ id: msg.id, result });
  if (msg.method === "ui/initialize") {
    answer({ hostCapabilities: { serverResources: {} }, hostContext: { displayMode: "inline", availableDisplayModes: $("full").checked ? ["inline", "fullscreen"] : ["inline"], ...look() } });
  } else if (msg.method === "ui/notifications/initialized") {
    send({ method: "ui/notifications/tool-result", params: toolResult() });
  } else if (msg.method === "ui/request-display-mode") {
    mode = msg.params.mode; frame.className = mode === "fullscreen" ? "fullscreen" : "";
    answer({ mode });
  } else if (msg.method === "ui/notifications/size-changed") {
    if (mode === "inline") frame.style.height = msg.params.height + "px";
  } else if (msg.method === "resources/read") {
    answer({ contents: [{ uri: msg.params.uri, mimeType: "text/plain", text: savedStrokes[msg.params.uri] ?? "" }] });
  } else if (msg.method === "tools/call") {
    if (msg.params.name === "canvas_image") {
      answer({ content: [{ type: "text", text: "{}" }, { type: "image", mimeType: picture.mimeType, data: picture.data }] });
    } else if (msg.params.name === "given_picture") {
      answer({ content: [{ type: "text", text: "{}" }, ...(given ? [{ type: "image", ...given }] : [])] });
    } else if (msg.params.name === "save_picture") {
      given = msg.params.arguments.picture;
      const short = { ...msg.params.arguments, picture: { ...given, data: given.data.slice(0, 60) + "… (" + given.data.length + " characters of base64)" } };
      $("saved").textContent = JSON.stringify({ ...msg.params, arguments: short }, null, 2);
      showPicture(given);
      answer({ content: [{ type: "text", text: JSON.stringify({ message: "Saved: " + given.mimeType + ", " + Math.round(given.data.length * 3 / 4096) + " KB." }) }] });
    } else {
      $("saved").textContent = JSON.stringify(msg.params, null, 2);
      const strokes = msg.params.arguments.strokes;
      savedStrokes[config.strokesResource] = strokes;
      draw(strokes);
      answer({ content: [{ type: "text", text: JSON.stringify({ message: "Saved: " + strokes.split(/[;\\n]/).length + " mark(s), " + strokes.length + " characters." }) }] });
    }
  }
});

$("file").addEventListener("change", () => {
  const file = $("file").files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => { picture = shrink(img); imageId = "own-" + Date.now(); URL.revokeObjectURL(img.src); $("mode").value = "mask"; open(); };
  img.src = URL.createObjectURL(file);
});
for (const id of ["mode", "regions", "full", "meta"]) $(id).addEventListener("change", open);
$("reload").addEventListener("click", open);
open();
</script>
</body>
</html>
`;

const target = new URL("../dist/playground.html", import.meta.url);
writeFileSync(target, html);
console.log(`playground.html: ${(html.length / 1024).toFixed(1)} KB`);
