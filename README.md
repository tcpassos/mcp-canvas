# mcp-canvas

A light canvas for a chat: the user paints an area of a picture, or draws on a blank
sheet, inside the conversation, and your MCP server gets what they drew. It is an
[MCP App](https://modelcontextprotocol.io/extensions/apps/overview): one HTML file of
about 20 KB, with no dependencies and no network access, that any MCP server can serve.

- Brush and eraser, with the brush shown at its real size under the pointer.
- Undo, redo, clear (`Ctrl+Z`, `Ctrl+Shift+Z`); `[` and `]` change the brush size.
- Zoom (`+` and `−`, `Ctrl` + wheel, pinch) and move (hold `Space`, the Move tool, two
  fingers).
- The whole window, in chat programs that offer it.
- Mouse, pen and touch.

What it is for: inpainting masks and pose or layout sketches for image models, driven
from a chat. It was taken out of [easel](https://github.com/tcpassos/easel).

## How it works

```
assistant ── calls ──> your tool `mark_area`          (declares ui://…/canvas)
chat program ── shows the page ──> the user paints
page ── calls ──> your tool `save_mask(strokes=…)`    (hidden from the assistant)
```

1. Your server serves the page as a `ui://` resource and has a tool that declares it.
2. That tool answers with a **config** under the key `mcp-canvas`: the mode, the size,
   the picture, and the tool to call on Done.
3. The page sends back the **strokes as text** (`48:120,80 130,84;…`), not a picture:
   a chat program may show the user the arguments before it runs the save tool, and a
   few hundred characters can be shown where an image cannot. Your server draws the
   mask from them.

Neither the picture nor the mask passes through the language model.

## Use it from Python

```
pip install "git+https://github.com/tcpassos/mcp-canvas#subdirectory=python"
```

```python
import mcp_canvas

@mcp.resource("ui://my-server/canvas", mime_type=mcp_canvas.RESOURCE_MIME)
def canvas_page() -> str:
    return mcp_canvas.page()

@mcp.tool(meta={"ui": {"resourceUri": "ui://my-server/canvas"}}, structured_output=False)
def mark_area(image_id: str) -> CallToolResult:
    data, width, height = mcp_canvas.shrink_for_canvas(load(image_id))
    config = mcp_canvas.canvas_config(
        "mask", width, height, image=data,
        image_tool="canvas_image", image_arguments={"image_id": image_id},
        save_tool="save_mask", save_arguments={"image_id": image_id})
    text, meta = mcp_canvas.tool_result(config, message="Ask the user to paint the area.")
    return CallToolResult(content=[TextContent(type="text", text=text)], meta=meta)

@mcp.tool(meta={"ui": {"visibility": ["app"]}}, structured_output=False)
def save_mask(image_id: str, strokes: str) -> str:
    mask = mcp_canvas.draw_mask(strokes, load(image_id).size)   # white is painted
    ...
    return json.dumps({"message": "Area saved. Now say what to put there."})
```

[`examples/server.py`](examples/server.py) is a complete server to run and copy from.

## Use it from TypeScript (Node)

```
npm install github:tcpassos/mcp-canvas
```

The package has no dependencies. With the MCP TypeScript SDK:

```ts
import { canvasConfig, drawMask, encodePng, page, RESOURCE_MIME, toolResult } from "mcp-canvas";

server.registerResource("canvas", "ui://my-server/canvas", { mimeType: RESOURCE_MIME }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: RESOURCE_MIME, text: page() }],
}));

server.registerTool("mark_area", {
  description: "Show an image with a brush, for the user to paint an area of it.",
  inputSchema: { image_id: z.string() },
  _meta: { ui: { resourceUri: "ui://my-server/canvas" } },
}, async ({ image_id }) => {
  const { jpeg, width, height } = await shrunk(image_id);     // at most 1024 on the longest side
  const config = canvasConfig({
    mode: "mask", width, height, image: jpeg,
    imageTool: "canvas_image", imageArguments: { image_id },
    saveTool: "save_mask", saveArguments: { image_id },
  });
  const result = toolResult(config, { message: "Ask the user to paint the area." });
  return { content: [{ type: "text", text: result.text }], _meta: result.meta };
});

server.registerTool("save_mask", {
  inputSchema: { image_id: z.string(), strokes: z.string() },
  _meta: { ui: { visibility: ["app"] } },
}, async ({ image_id, strokes }) => {
  const mask = drawMask(strokes, await sizeOf(image_id));     // { width, height, data }: white is painted
  await store(image_id, encodePng(mask));
  return { content: [{ type: "text", text: JSON.stringify({ message: "Area saved." }) }] };
});
```

`drawMask` and `drawSketch` give one byte per pixel; `encodePng` makes a PNG file of
it. The package does not read or shrink pictures: use the image library you already
have, and `canvasSize` for the size to shrink to.
[`examples/server.ts`](examples/server.ts) is a complete server.

## Use it from another language

Serve [`python/mcp_canvas/canvas.html`](python/mcp_canvas/canvas.html) (or `dist/index.html`
from a build) with the MIME type `text/html;profile=mcp-app`, and send a config:

```json
{
  "version": 1,
  "mode": "mask",
  "width": 1024, "height": 768,
  "image": { "mimeType": "image/jpeg", "data": "<base64>" },
  "imageTool": { "name": "canvas_image", "arguments": { "image_id": "a1" } },
  "saveTool": { "name": "save_mask", "arguments": { "image_id": "a1" } },
  "labels": { "hint": "Paint the area to change, then press Done." }
}
```

[`schema/config.schema.json`](schema/config.schema.json) is the full description.

**Where the config goes.** The page reads it from the result of the tool that opened
it, under `"mcp-canvas"`, in this order: `_meta`, `structuredContent`, a JSON text
block. Put the whole config with the picture in `_meta`, which a chat program does not
show the language model, and the config without `image` in the text, with an
`imageTool`: some chat programs do not pass `_meta` to the page, and then it asks for
the picture.

**What comes back.** The save tool is called with its `arguments` plus `strokes`:

```
size:x,y x,y ...;size:x,y ...        48:120,80 130,84 150,90;60e:400,300
```

One stroke per `;`, in the order drawn. `size` is the brush width and `x,y` whole
numbers, both in canvas pixels (the config's `width` × `height`); an `e` after the size
marks an eraser stroke. To draw them: for each stroke a round-capped line of that width
through its points, white for a brush and black for an eraser, on black.
[`python/mcp_canvas/strokes.py`](python/mcp_canvas/strokes.py) and
[`src/server/strokes.ts`](src/server/strokes.ts) are the two versions to port from.

The save tool may answer with JSON `{"message": "…"}` to show the user, or
`{"error": "…"}`.

## Chat programs

| | |
|---|---|
| Open WebUI 0.13.5 | Shows the page in the conversation. Offers no full window. Asks the user to confirm the save. |
| Others | Not tried yet. The page speaks MCP Apps `2026-01-26` and uses only `ui/initialize`, `tools/call`, `ui/request-display-mode` and size notifications. |

A chat program that does not show MCP Apps still calls your tool; the user just sees
no page.

## Develop

```
npm install         # builds too
npm run build       # dist/index.html (copied to python/mcp_canvas/canvas.html) and dist/lib
npm test            # the core and the Node library, without a browser
npm run e2e         # the built page in Chromium, framed by a stand-in chat program
pip install -e "python[test,example]" && pytest python
```

The built page is committed in the Python package so that installing from git needs no
Node; CI fails when it is not the one the sources build.

```
src/core/     strokes, the document and its history, the config, zoom arithmetic (no DOM)
src/tools/    what the pointer does: brush, eraser, move. A new tool implements `Tool`
src/view/     drawing strokes on the canvas
src/host/     the program that shows the page: `Host`, and MCP Apps over postMessage
src/ui/       the editor that joins them, and the page's elements
src/server/   the Node library: the page, the config, the strokes as images
python/       the page, the config and the strokes for a Python server
```

To use the editor in a page of your own, without a chat program, implement `Host`
(`src/host/host.ts`) and pass it to `Editor`.

## License

MIT.
