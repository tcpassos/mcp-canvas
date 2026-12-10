# mcp-canvas

A light canvas for a chat: the user paints an area of a picture, or draws on a blank
sheet, inside the conversation, and your MCP server gets what they drew. It is an
[MCP App](https://modelcontextprotocol.io/extensions/apps/overview): one HTML file of
about 50 KB, with no dependencies and no network access, that any MCP server can serve.

**[Try it in the browser](https://tcpassos.github.io/mcp-canvas/)**: the page with a
stand-in chat around it, nothing to install.

![Three named regions marked on a picture: one with the brush, one with the lasso, one with the rectangle](docs/mask.jpg)

| A sketch over a reference picture | On a narrow screen |
| --- | --- |
| ![A sheet with a faint picture under it and its shapes traced in pen](docs/sketch.jpg) | <img src="docs/phone.jpg" width="300" alt="The same editor on a phone, with the tools under the picture"> |

- Brush and eraser, with the brush shown at its real size under the pointer. `Shift`
  draws a straight line; `Alt` or the right button takes paint away with any tool.
- Rectangle, ellipse, lasso and bucket, to mark a large area without painting all of
  it; invert, to mark everything except what was painted.
- Several named regions on one picture, each in its colour, when your server asks for
  them.
- A moving outline around what is marked, the overlay's strength, a look at the
  picture without it.
- Undo, redo, clear (`Ctrl+Z`, `Ctrl+Shift+Z`); `[` and `]` change the brush size; a
  letter selects each tool.
- Zoom (`Ctrl` + wheel, pinch, the buttons) and move (hold `Space`, the Move tool, two
  fingers). The whole window, in chat programs that offer it.
- On a sketch: a pen, outlined shapes, and a picture under the sheet to trace over
  (sent by your server, or pasted or dropped by the user).
- Mouse, pen and touch; a layout of its own on a narrow screen.
- No button to remember: with a mouse, what is drawn is saved when the pointer goes back
  to the chat, once for each change. A Done button appears where that cannot work: on
  a touch screen, after a stroke made with a finger or a pen, and after a save that
  failed.
- What is drawn is still there when the user comes back to the conversation: it is
  kept in the browser, where the chat program lets a page keep things, under the
  arguments of your save tool (so give each sheet its own). Where it does not, the
  page reads what your server last saved, if you give it a `strokesResource`.
- Light and dark: it follows the chat program's theme, takes its background, text
  colour and font when it gives them, and changes with it. When the chat says nothing,
  it follows the system.

Your server picks which of the tools are offered.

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
   the picture, and the tool to call to save (when the user goes back to the chat, or on Done).
3. The page sends back **what was drawn as text** (`48:120,80 130,84;…`), not a picture:
   a chat program may show the user the arguments before it runs the save tool, and a
   few hundred characters can be shown where an image cannot. Your server draws the
   mask from it.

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

`canvas_config` also takes `tools=[...]` (which tools, in which order),
`brush={"size": ..., "min": ..., "max": ...}` and `regions={"names": [...]}`; with
regions, `draw_regions` gives one mask per region and `draw_mask` all of them as one.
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

`drawMask`, `drawRegions` and `drawSketch` give one byte per pixel; `encodePng` makes a
PNG file of it. `canvasConfig` also takes `tools`, `brush` and `regions`. The package does not read or shrink pictures: use the image library you already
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

Optional, all of them:

| | |
|---|---|
| `tools` | Which tools are offered and in which order, among `brush`, `eraser`, `rect`, `ellipse`, `lasso`, `fill`, `move`. Default: all that suit the mode. |
| `brush` | `{ "size", "min", "max" }` in canvas pixels. Default: sized against the canvas. |
| `regions` | A mask only. `{}` lets the user add named regions; `{ "names": ["hair", "coat"] }` opens with these; `"max"` is how many there can be (6 at most). Without it there is one mask and no list of regions. |
| `image`, `imageTool` on a sketch | A picture shown faintly under the sheet, to trace over. |
| `strokesArgument` | The name of the argument the text goes in. Default `strokes`. |
| `strokesResource` | The URI of a resource of your server whose text is what the save tool last got for this sheet (empty when nothing). The page reads it as it opens, when the browser kept no drawing, and puts it back on the sheet. With it, keep the text your save tool gets. |

[`schema/config.schema.json`](schema/config.schema.json) is the full description.

**Where the config goes.** The page reads it from the result of the tool that opened
it, under `"mcp-canvas"`, in this order: `_meta`, `structuredContent`, a JSON text
block. Put the whole config with the picture in `_meta`, which a chat program does not
show the language model, and the config without `image` in the text, with an
`imageTool`: some chat programs do not pass `_meta` to the page, and then it asks for
the picture.

**What comes back.** The save tool is called with its `arguments` plus `strokes`, a
list of marks joined by `;` in the order they were drawn:

```
48:120,80 130,84 150,90          a stroke: brush width, then the points it went through
60e:400,300                      the same with an e: an eraser stroke
a:50,50 250,50 250,200 50,200    an area: a filled outline (rectangle, ellipse, lasso, bucket)
a:0,0 9,0 9,9 0,9|3,3 6,3 6,6    rings separated by |: inside is where an odd number overlap
ae:100,80 200,80 150,170         the same with an e: paint taken away
i                                invert: what is painted so far becomes what is not
```

Sizes and `x,y` are whole numbers in canvas pixels (the config's `width` × `height`).
To draw them, start from black and take the marks in order: a stroke is a round-capped
line of its width through its points, an area is its rings filled by the even-odd rule,
both white, or black when they erase; `i` swaps black and white.

With `regions` in the config the text has one line per region that has something
painted, `name=marks`, and each region is drawn on its own:

```
hair=48:120,80 130,84
coat=a:50,300 250,300 250,500 50,500
```

[`python/mcp_canvas/strokes.py`](python/mcp_canvas/strokes.py) and
[`src/server/strokes.ts`](src/server/strokes.ts) are the two versions to port from.

The save tool may answer with JSON `{"message": "…"}` to show the user, or
`{"error": "…"}`.

When the user clears a sheet that was saved, the save tool is called once more with
empty `strokes`: forget what you had for it.

## Chat programs

| | |
|---|---|
| Open WebUI 0.13.5 and 0.14.0 | Shows the page in the conversation. Offers no full window. Asks the user to confirm the save. Gives the page no storage, but lets it read a resource without asking: with a `strokesResource` the drawing is back when the conversation is opened again. |
| Claude Desktop | Works with a local server. Follows its theme, saves without asking the user, offers the whole window, and keeps what is drawn when the user leaves the conversation and comes back. After the page changes, it shows the new one only once it has been quit and started again. |
| Others | Not tried yet. The page speaks MCP Apps `2026-01-26` and uses only `ui/initialize`, `tools/call`, `resources/read` (where the host offers `serverResources`), `ui/request-display-mode`, size notifications and, for the theme, the host context. |

A chat program that does not show MCP Apps still calls your tool; the user just sees
no page.

## Develop

```
npm install         # builds too
npm run build       # dist/index.html (copied to python/mcp_canvas/canvas.html) and dist/lib
npm test            # the core and the Node library, without a browser
npm run e2e         # the built page in Chromium, framed by a stand-in chat program
npm run playground  # dist/playground.html: the page with a stand-in chat, to try by hand
npm run screenshots # docs/*.jpg, the pictures above, taken from the playground
pip install -e "python[test,example]" && pytest python
```

The built page is committed in the Python package so that installing from git needs no
Node; CI fails when it is not the one the sources build.
Each push to `main` publishes the playground on GitHub Pages (`.github/workflows/pages.yml`).

```
src/core/     marks and their text form, the document and its history, the config,
              shapes, the bucket's fill, zoom arithmetic (no DOM)
src/tools/    what the pointer does: brush, eraser, shapes, lasso, bucket, move.
              A new tool implements `Tool` and gets an entry in `toolbox.ts`
src/view/     drawing the layers on the canvas, and the outline around them
src/host/     the program that shows the page: `Host`, and MCP Apps over postMessage
src/ui/       the editor that joins them, the list of regions, the page's elements
src/server/   the Node library: the page, the config, what was drawn as images
python/       the same for a Python server
```

To use the editor in a page of your own, without a chat program, implement `Host`
(`src/host/host.ts`) and pass it to `Editor`. `HostInfo.look` and `Host.onLook` are optional: they
carry the theme and colours of what is around the page.

## License

MIT.
