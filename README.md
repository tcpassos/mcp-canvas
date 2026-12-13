# mcp-canvas

A light page for pictures in a chat: the user paints an area of a picture, draws on a blank
sheet, or gives a picture of their own, inside the conversation, and your MCP server
gets what they drew or gave. It is an
[MCP App](https://modelcontextprotocol.io/extensions/apps/overview): one HTML file of
about 60 KB, with no dependencies, that any MCP server can serve. It uses no network,
unless you give it a `saveUrl` to send the user's picture to.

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
- A picture from the user, when your server needs one: chosen as a file, pasted or
  dropped, shrunk by the page to the size you ask for, and saved at once.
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

What it is for: inpainting masks and pose or layout sketches for image models, and any
server that needs the user to mark, draw or hand over a picture, driven from a chat. It was taken out of [arthouse](https://github.com/tcpassos/arthouse).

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
With the mode `"picture"` the user gives a picture instead of drawing, and `read_picture`
opens what the save tool gets: see [A picture from the user](#a-picture-from-the-user).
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
With `mode: "picture"` the user gives a picture instead of drawing: see
[A picture from the user](#a-picture-from-the-user).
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

`mode` is `mask`, `sketch` or `picture`. This is the config of the two where the user
draws; [`picture`](#a-picture-from-the-user) has a few fields of its own.

Optional, all of them:

| | |
|---|---|
| `tools` | Which tools are offered and in which order, among `brush`, `eraser`, `rect`, `ellipse`, `lasso`, `fill`, `move`. Default: all that suit the mode. |
| `brush` | `{ "size", "min", "max" }` in canvas pixels. Default: sized against the canvas. |
| `regions` | A mask only. `{}` lets the user add named regions; `{ "names": ["hair", "coat"] }` opens with these; `"max"` is how many there can be (6 at most). Without it there is one mask and no list of regions. |
| `image`, `imageTool` on a sketch | The picture the page opens with is optional there: shown faintly under the sheet, to trace over. |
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

## A picture from the user

For a server that needs a picture from the user: to edit it, to use as a reference, to
attach to a record. With the mode `picture` the page has no sheet and no tools: it has a
button to choose a file, and a picture can be pasted or dropped on it too. As soon as
the user gives one the page shows it and saves it; there is no Done. Another picture
replaces the first and is saved again.

```json
{
  "version": 1,
  "mode": "picture",
  "maxWidth": 1024, "maxHeight": 1024,
  "saveTool": { "name": "save_picture", "arguments": { "picture_id": "p1" } },
  "imageTool": { "name": "given_picture", "arguments": { "picture_id": "p1" } },
  "labels": { "hint": "Give the photo to start from." }
}
```

There is no canvas in this mode, so no `width` and `height`, and none of the fields
about drawing (`tools`, `brush`, `regions`, `strokesArgument`, `strokesResource`): the
page does not read them, and `canvas_config` and `canvasConfig` refuse them. It has
these instead:

| | |
|---|---|
| `maxWidth`, `maxHeight` | Required. The picture is shrunk to fit inside these pixels, its shape kept. A smaller one is sent as it is. |
| `pictureArgument` | The name of the argument the picture goes in. Default `picture`. |
| `saveUrl` | An `https` or `http` URL the page sends the picture to first, without going through the chat program: see below. |

`saveTool`, `image`, `imageTool` and `labels` are as in the other modes. `image` and
`imageTool` are the picture the page opens with: here, the one the user already gave,
so that they see it when the chat program shows the page again. An `imageTool` that
fails, or answers with no image, means none was given yet.

**What the page takes.** PNG, JPEG and WebP files of 40 MB at most. Anything else is
refused with a line to the user. These are the page's own limits, not settings.

**What comes back.** The picture, turned the way its EXIF says and shrunk when it is
larger than asked, changed as little as can be: a PNG when any of it is transparent,
with what is transparent kept so; a JPEG (quality 0.9) otherwise. What to do with
transparency is up to your server. The save tool is called with its `arguments` plus
the picture, in the same shape as `image` in a config: the MIME type and the file in
base64, with no `data:` in front:

```json
{ "picture_id": "p1", "picture": { "mimeType": "image/jpeg", "data": "/9j/4AAQSkZJRgABAQ…" } }
```

It answers as in the other modes, with `{"message": "…"}` or `{"error": "…"}`.

```python
config = mcp_canvas.canvas_config(
    "picture", max_width=1024, max_height=1024,
    image_tool="given_picture", image_arguments={"picture_id": picture_id},
    save_tool="save_picture", save_arguments={"picture_id": picture_id})

@mcp.tool(meta={"ui": {"visibility": ["app"]}}, structured_output=False)
def save_picture(picture_id: str, picture: dict[str, str]) -> str:
    image = mcp_canvas.read_picture(picture)   # a PIL image, RGBA when it came as a PNG
    ...
    return json.dumps({"message": "Picture saved. Now say what to do with it."})
```

In TypeScript `canvasConfig({ mode: "picture", maxWidth, maxHeight, saveTool, … })` takes
the same fields, and `Buffer.from(picture.data, "base64")` is the file.

**Past the chat program, with `saveUrl`.** A picture is a few hundred kilobytes of
base64 in a tool call, which a chat program may show the user or ask them to confirm.
With a `saveUrl` the page first sends the file straight to your server:

```
POST <saveUrl>
Content-Type: image/jpeg          (or image/png)

<the file>
```

- An answer of 2xx is a save. Its JSON body, if it has one, is read as a save tool's
  answer: `{"message": "…"}` is shown to the user.
- Any other answer is an error, shown to the user with the `error` text of its JSON
  body when there is one. The save tool is not called.
- When the request cannot be made at all, the page calls the save tool with the same
  picture, as if there were no `saveUrl`. So the save tool is always needed.

That last case is the usual one until the chat program lets the page connect to your
server: a chat program frames the page so that it reaches no host the server did not
name. In MCP Apps, name the origin of `saveUrl` in the `_meta.ui.csp.connectDomains` of
the page's resource:

```json
{ "ui": { "csp": { "connectDomains": ["https://my-server.example"] } } }
```

Without it, or in a chat program that does not read it, the page falls back to the save
tool by itself.

In that frame the page has no origin of its own, so for the browser the POST comes from
another site and carries no cookies: answer it, and the `OPTIONS` request the browser
sends before it, with `Access-Control-Allow-Origin: *` and
`Access-Control-Allow-Headers: Content-Type`, and put in the URL itself what tells you
which picture this is and that it may be stored (an id that cannot be guessed, made by
the tool that opens the page). A page shown over `https` cannot post to an `http` URL,
other than `localhost` in most browsers.

[`examples/server.py`](examples/server.py) and [`examples/server.ts`](examples/server.ts)
have this mode as `give_picture`, with the save tool only. It has not been tried in a
chat program yet, only in the stand-in one of the tests and of the playground.

## Chat programs

| | |
|---|---|
| Open WebUI 0.13.5 and 0.14.0 | Shows the page in the conversation. Offers no full window. Asks the user to confirm the save. Gives the page no storage, but lets it read a resource without asking: with a `strokesResource` the drawing is back when the conversation is opened again. |
| Claude Desktop | Works with a local server. Follows its theme, saves without asking the user, offers the whole window, and keeps what is drawn when the user leaves the conversation and comes back. After the page changes, it shows the new one only once it has been quit and started again. |
| Others | Not tried yet. The page speaks MCP Apps `2026-01-26` and uses only `ui/initialize`, `tools/call`, `resources/read` (where the host offers `serverResources`), `ui/request-display-mode`, size notifications and, for the theme, the host context. With a `saveUrl`, it also asks the browser for that URL. |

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
src/ui/       the editor that joins them, the list of regions, the page's elements,
              and picture mode, where the user gives a picture instead of drawing
src/server/   the Node library: the page, the config, what was drawn as images
python/       the same for a Python server
```

To use the editor in a page of your own, without a chat program, implement `Host`
(`src/host/host.ts`) and pass it to `Editor`. `HostInfo.look` and `Host.onLook` are optional: they
carry the theme and colours of what is around the page.

## License

MIT.
