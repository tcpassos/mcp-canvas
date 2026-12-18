// End-to-end tests of the built page, in a real browser, framed by a stand-in chat
// program. Run `npm run build` first. Needs Playwright with Chromium.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostHtml } from "./host.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const pageHtml = readFileSync(new URL("../../dist/index.html", import.meta.url), "utf8");
const work = mkdtempSync(join(tmpdir(), "mcp-canvas-"));

// A 400x300 picture: plain grey, as a PNG made in the browser would be overkill here.
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const image = { mimeType: "image/png", data: PIXEL };
const SIZE = { width: 400, height: 300 };

const config = (extra = {}) => ({
  version: 1, mode: "mask", ...SIZE, image,
  saveTool: { name: "save_mask", arguments: { generation_id: "g1" } }, ...extra,
});
const meta = (cfg) => ({ content: [{ type: "text", text: "{}" }], _meta: { "mcp-canvas": cfg } });
const saveAnswer = { content: [{ type: "text", text: JSON.stringify({ message: "Area saved." }) }] };

const browser = await chromium.launch();
let failures = 0;

async function scenario(name, options, body) {
  const viewport = options.narrow ? { width: 390, height: 800 } : { width: 1200, height: 800 };
  const context = await browser.newContext({ viewport, hasTouch: !!options.touch || !!options.narrow, colorScheme: options.scheme ?? "dark" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const file = join(work, `${name.replace(/\W+/g, "-")}.html`);
  writeFileSync(file, hostHtml(pageHtml, { modes: ["inline"], saveAnswer, imageToolName: "canvas_image", image, ...options }));
  try {
    await page.goto(pathToFileURL(file).href);
    const app = page.frameLocator("#app");
    await body({ page, app, context });
    assert.deepEqual(errors, [], "the page raised errors");
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n     ${String(error.message).split("\n").join("\n     ")}`);
  }
  await context.close();
}

const painted = (app) => app.locator("#paint").evaluate((canvas) => {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]) count++;
  return count;
});
const box = async (app, selector = "#frame") => await app.locator(selector).boundingBox();
async function drag(page, from, to, steps = 6) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}
/** Saves as the user of that screen does: Done after a touch, the mouse out of the page otherwise. */
const strokesSaved = async (page, app) => {
  if (await app.locator("#done").isVisible()) await app.locator("#done").click();
  else {
    const outer = await page.locator("iframe").boundingBox();
    await page.mouse.move(outer.x + outer.width / 2, outer.y + outer.height + 30, { steps: 4 });
  }
  await page.waitForFunction(() => window.saved !== null);
  return await page.evaluate(() => window.saved);
};
const noStorage = (context) => context.addInitScript(() =>
  Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } }));

const near = (actual, expected, slack, what) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${what}: ${actual}, expected about ${expected}`);

await scenario("opens with the picture, shows the brush ring at its size", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  near(frame.width, 400, 1, "frame width");
  near(frame.height, 300, 1, "frame height");
  await page.mouse.move(frame.x + 120, frame.y + 90);
  const ring = await box(app, "#ring");
  const size = Number(await app.locator("#size").inputValue());
  near(ring.width, size, 1, "ring width");
  near(ring.x + ring.width / 2, frame.x + 120, 1, "ring centre x");
  near(ring.y + ring.height / 2, frame.y + 90, 1, "ring centre y");
  assert.equal(await app.locator("#expand").isHidden(), true, "no full window offered by this host");
});

await scenario("paints, undoes, redoes, clears, and saves the strokes", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await drag(page, { x: frame.x + 50, y: frame.y + 50 }, { x: frame.x + 150, y: frame.y + 60 });
  const one = await painted(app);
  await drag(page, { x: frame.x + 200, y: frame.y + 200 }, { x: frame.x + 300, y: frame.y + 220 });
  const two = await painted(app);
  assert.ok(two > one && one > 0, "two strokes paint more than one");
  await app.locator("#undo").click();
  assert.equal(await painted(app), one, "undo takes the last stroke away");
  await app.locator("#redo").click();
  assert.equal(await painted(app), two, "redo brings it back");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  assert.equal(await painted(app), 0, "Ctrl+Z twice empties the canvas");
  assert.equal(await app.locator("#undo").isDisabled(), true);
  await page.keyboard.press("Control+Shift+z");
  await app.locator("#clear").click();
  assert.equal(await painted(app), 0);
  await app.locator("#undo").click();
  assert.equal(await painted(app), one, "undo brings back what clear took");
  const saved = await strokesSaved(page, app);
  assert.equal(saved.name, "save_mask");
  assert.equal(saved.arguments.generation_id, "g1");
  assert.match(saved.arguments.strokes, /^\d+:50,50( \d+,\d+)* 150,60$/);
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
});

await scenario("says plainly when the chat does not let the page save", { toolResult: meta(config()), refuseCalls: true }, async ({ page, app }) => {
  await app.locator("#paint").waitFor();
  const frame = await box(app);
  await drag(page, { x: frame.x + 50, y: frame.y + 50 }, { x: frame.x + 150, y: frame.y + 60 });
  await strokesSaved(page, app);
  await app.locator("#status", { hasText: "The chat did not pass the save on, so nothing is kept." }).waitFor();
  assert.match(await app.locator("#status").textContent(), /widget here\. Tell the chat in words/);
});

await scenario("keeps what is drawn for when the chat shows the page again", { toolResult: meta(config()) }, async ({ page, app, context }) => {
  await app.locator("#paint").waitFor();
  const frame = await box(app);
  await drag(page, { x: frame.x + 60, y: frame.y + 60 }, { x: frame.x + 160, y: frame.y + 90 });
  const before = await painted(app);
  assert.ok(before > 0);
  await page.reload();
  await app.locator("#status", { hasText: "What you drew before is back" }).waitFor();
  // Kept as the text a save sends, with whole pixels: a few on the edge may differ.
  assert.ok(Math.abs(await painted(app) - before) < before * 0.01, "the same drawing is on the sheet");
  assert.equal(await app.locator("#undo").isDisabled(), true, "it is where the sheet starts, not a step to undo");
  await app.locator("#clear").click();
  await page.reload();
  await app.locator("#status", { hasText: "Paint over the area" }).waitFor();
  assert.equal(await painted(app), 0, "a cleared sheet stays clear");

  // A chat program that gives the page no storage: it works as a page that keeps nothing.
  await noStorage(context);
  await page.reload();
  await app.locator("#paint").waitFor();
  await drag(page, { x: frame.x + 60, y: frame.y + 60 }, { x: frame.x + 160, y: frame.y + 90 });
  assert.ok(await painted(app) > 0);
  await page.reload();
  await app.locator("#status", { hasText: "Paint over the area" }).waitFor();
  assert.equal(await painted(app), 0);
});

await scenario("saves by itself when the mouse goes back to the chat", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#paint").waitFor();
  const saves = () => page.evaluate(() => window.calls.filter((call) => call === "tools/call:save_mask").length);
  const frame = await box(app);
  const outer = await page.locator("iframe").boundingBox();
  const leave = async () => {
    await page.mouse.move(outer.x + outer.width / 2, outer.y + outer.height + 30, { steps: 4 });
    await page.waitForTimeout(1100);
  };
  await app.locator("#status", { hasText: "then go on in the chat" }).waitFor();
  await page.mouse.move(frame.x + 20, frame.y + 20);
  await leave();
  assert.equal(await saves(), 0, "an empty sheet is not sent, and nothing is said");
  await app.locator("#status", { hasText: "then go on in the chat" }).waitFor();

  await drag(page, { x: frame.x + 60, y: frame.y + 60 }, { x: frame.x + 160, y: frame.y + 90 });
  await page.mouse.move(outer.x + outer.width / 2, outer.y + outer.height + 30, { steps: 4 });
  await page.mouse.move(frame.x + 20, frame.y + 20, { steps: 4 });
  await page.waitForTimeout(1100);
  assert.equal(await saves(), 0, "a mouse that comes right back has not left");
  await leave();
  assert.equal(await saves(), 1, "what is drawn is sent once the mouse has left");
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
  await page.mouse.move(frame.x + 20, frame.y + 20);
  await leave();
  assert.equal(await saves(), 1, "the same drawing is not sent again");

  await drag(page, { x: frame.x + 200, y: frame.y + 200 }, { x: frame.x + 260, y: frame.y + 220 });
  await leave();
  assert.equal(await saves(), 2, "a change is");

  // What the browser kept comes back as it was, and is not news to the server.
  await page.reload();
  await app.locator("#status", { hasText: "What you drew before is back" }).waitFor();
  await page.mouse.move(frame.x + 20, frame.y + 20);
  await leave();
  assert.equal(await saves(), 0);
});

await scenario("brings back what the server last saved, where the browser kept nothing", {
  toolResult: meta(config({ strokesResource: "test://strokes/g1" })), resources: { "test://strokes/g1": "20:60,60 160,90" },
}, async ({ page, app, context }) => {
  await noStorage(context);
  await page.reload();
  await app.locator("#status", { hasText: "What you drew before is back" }).waitFor();
  assert.ok(await painted(app) > 0, "the saved drawing is on the sheet");
  assert.equal(await page.evaluate(() => window.read), "test://strokes/g1");
  const saves = () => page.evaluate(() => window.calls.filter((call) => call === "tools/call:save_mask").length);
  const frame = await box(app);
  const outer = await page.locator("iframe").boundingBox();
  const leave = async () => {
    await page.mouse.move(outer.x + outer.width / 2, outer.y + outer.height + 30, { steps: 4 });
    await page.waitForTimeout(1100);
  };
  await page.mouse.move(frame.x + 20, frame.y + 20);
  await leave();
  assert.equal(await saves(), 0, "what the server already has is not sent back to it");
  // Cleared after it was saved: the server is told, or it would come back.
  await app.locator("#clear").click();
  await leave();
  assert.equal(await saves(), 1);
  assert.equal(await page.evaluate(() => window.saved.arguments.strokes), "", "an empty sheet is sent as empty text");
});

await scenario("what the browser kept comes before what the server saved", {
  toolResult: meta(config({ strokesResource: "test://strokes/g1" })), resources: { "test://strokes/g1": "20:60,60 160,90" },
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "What you drew before is back" }).waitFor();
  const saved = await painted(app);
  const frame = await box(app);
  await drag(page, { x: frame.x + 60, y: frame.y + 200 }, { x: frame.x + 300, y: frame.y + 240 });
  const more = await painted(app);
  assert.ok(more > saved);
  await page.reload();
  await app.locator("#status", { hasText: "What you drew before is back" }).waitFor();
  assert.ok(Math.abs(await painted(app) - more) < more * 0.01, "the newer drawing, not yet saved, is the one that returns");
});

await scenario("opens empty when the saved drawing cannot be read", {
  toolResult: meta(config({ strokesResource: "test://strokes/gone" })), resources: {},
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "Paint over the area" }).waitFor();
  assert.equal(await painted(app), 0);
  assert.equal(await page.evaluate(() => window.read), "test://strokes/gone");
});

await scenario("does not ask for the saved drawing where the chat lets no page read resources", {
  toolResult: meta(config({ strokesResource: "test://strokes/g1" })),
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "Paint over the area" }).waitFor();
  assert.equal(await page.evaluate(() => window.calls.includes("resources/read")), false);
});

await scenario("zooms and moves, and strokes stay in canvas pixels", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  assert.equal(await app.locator("#zoom-out").isDisabled(), true);
  await app.locator("#zoom-in").click();   // 1.5x about the centre
  await app.locator("#zoom-in").click();   // 2.25x
  // The centre of the frame is still the centre of the canvas.
  await drag(page, { x: frame.x + 200, y: frame.y + 150 }, { x: frame.x + 200, y: frame.y + 150 });
  // Hold Space and drag: the picture moves 90 frame pixels right, 45 down.
  await page.mouse.move(frame.x + 200, frame.y + 150);
  await page.keyboard.down("Space");
  await drag(page, { x: frame.x + 200, y: frame.y + 150 }, { x: frame.x + 290, y: frame.y + 195 });
  await page.keyboard.up("Space");
  await drag(page, { x: frame.x + 200, y: frame.y + 150 }, { x: frame.x + 200, y: frame.y + 150 });
  const ring = await box(app, "#ring");
  near(ring.width, Number(await app.locator("#size").inputValue()) * 2.25, 1.5, "ring grows with the zoom");
  const saved = await strokesSaved(page, app);
  const [first, second] = saved.arguments.strokes.split(";").map((s) => s.split(":")[1].split(" ")[0].split(",").map(Number));
  near(first[0], 200, 1, "first tap x");
  near(first[1], 150, 1, "first tap y");
  near(second[0], 200 - 90 / 2.25, 1, "second tap x");
  near(second[1], 150 - 45 / 2.25, 1, "second tap y");
  // Ctrl + wheel zooms about the pointer; the Move tool drags without painting.
  await page.mouse.move(frame.x + 10, frame.y + 10);
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  assert.equal(await app.locator("#zoom-out").isDisabled(), true, "wheel zoomed all the way out");
  const before = await painted(app);
  await app.locator("[data-tool=move]").click();
  await drag(page, { x: frame.x + 100, y: frame.y + 100 }, { x: frame.x + 150, y: frame.y + 150 });
  assert.equal(await painted(app), before, "the Move tool paints nothing");
});

await scenario("takes the whole window where the host offers it", { modes: ["inline", "fullscreen"], toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  assert.equal(await app.locator("#expand").isVisible(), true);
  await app.locator("#expand").click();
  await page.waitForFunction(() => window.mode === "fullscreen");
  await page.waitForTimeout(100);
  const frame = await box(app);
  assert.ok(frame.height > 600 && frame.y + frame.height <= 800, `the picture fills the window height: ${frame.height}`);
  near(frame.width / frame.height, 4 / 3, 0.01, "shape kept");
  await drag(page, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
  const saved = await strokesSaved(page, app);
  const [x, y] = saved.arguments.strokes.split(":")[1].split(",").map(Number);
  near(x, 200, 1, "tap x in canvas pixels");
  near(y, 150, 1, "tap y in canvas pixels");
  await app.locator("#expand").click();
  await page.waitForFunction(() => window.mode === "inline");
});

await scenario("fetches the picture with imageTool when _meta is dropped", {
  toolResult: { content: [{ type: "text", text: JSON.stringify({ "mcp-canvas": config({ image: undefined, imageTool: { name: "canvas_image", arguments: { generation_id: "g1" } } }) }) }] },
}, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  assert.ok((await page.evaluate(() => window.calls)).includes("tools/call:canvas_image"));
  assert.match(await app.locator("#picture").getAttribute("src"), /^data:image\/png;base64,/);
});

await scenario("sketch: a blank sheet, a thin pen, outlined shapes, its own save tool", {
  toolResult: meta({ version: 1, mode: "sketch", width: 640, height: 480, saveTool: { name: "save_sketch", arguments: { sketch_id: "s1" } }, strokesArgument: "lines", labels: { hint: "Draw the pose." } }),
}, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  assert.equal(await app.locator("#tool-name").textContent(), "Pen");
  assert.equal(await app.locator("#size").inputValue(), "4");
  assert.equal(await app.locator("[data-tool=lasso]").count(), 0, "a sketch has no lasso");
  assert.equal(await app.locator("#invert").isHidden(), true);
  assert.equal(await app.locator("#picture").isHidden(), true);
  assert.equal(await app.locator("#status").innerText(), "Draw the pose.");
  assert.equal(await app.locator("#done").isHidden(), true, "with a mouse there is no Done to remember");
  const frame = await box(app);
  const k = frame.width / 640; // the sheet is shown smaller than its 640 pixels
  near(frame.width / frame.height, 4 / 3, 0.01, "shape kept");
  await drag(page, { x: frame.x + 100 * k, y: frame.y + 100 * k }, { x: frame.x + 200 * k, y: frame.y + 100 * k });
  await app.locator("[data-tool=rect]").click();
  await drag(page, { x: frame.x + 300 * k, y: frame.y + 200 * k }, { x: frame.x + 400 * k, y: frame.y + 260 * k });
  const saved = await strokesSaved(page, app);
  assert.equal(saved.name, "save_sketch");
  assert.equal(saved.arguments.sketch_id, "s1");
  assert.match(saved.arguments.lines, /^4:100,100[^;]* 200,100;4:300,200 400,200 400,260 300,260 300,200$/);
});

await scenario("two fingers pinch and move instead of painting", { touch: true, toolResult: meta(config()) }, async ({ page, app, context }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map(([x, y], id) => ({ x: frame.x + x, y: frame.y + y, id })) });
  await touch("touchStart", [[150, 150]]);
  await touch("touchMove", [[160, 150]]);
  await touch("touchStart", [[160, 150], [250, 150]]);
  await touch("touchMove", [[110, 150], [300, 150]]);
  await touch("touchEnd", []);
  assert.equal(await painted(app), 0, "what the first finger drew is gone");
  assert.equal(await app.locator("#zoom-out").isDisabled(), false, "the pinch zoomed in");
  await touch("touchStart", [[200, 150]]);
  await touch("touchMove", [[220, 150]]);
  await touch("touchEnd", []);
  assert.ok((await painted(app)) > 0, "one finger paints");
});

const tool = (app, id) => app.locator(`[data-tool=${id}]`).click();
const at = (frame, x, y) => ({ x: frame.x + x, y: frame.y + y });

await scenario("shapes, the lasso, the bucket and invert, with Alt to take paint away", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await tool(app, "rect");
  await drag(page, at(frame, 50, 50), at(frame, 250, 200));
  const rect = await painted(app);
  near(rect, 200 * 150, 900, "a rectangle of 200 by 150");
  await tool(app, "ellipse");
  await page.keyboard.down("Alt");
  await drag(page, at(frame, 100, 80), at(frame, 200, 170));
  await page.keyboard.up("Alt");
  const holed = await painted(app);
  near(rect - holed, Math.PI * 50 * 45, 500, "an ellipse taken out of it");
  await tool(app, "fill");
  await page.mouse.click(frame.x + 150, frame.y + 125);
  near(await painted(app), rect, 300, "the bucket fills the hole again");
  await page.mouse.click(frame.x + 150, frame.y + 125);
  near(await painted(app), rect, 300, "a second click on paint changes nothing");
  await tool(app, "lasso");
  await page.mouse.move(frame.x + 300, frame.y + 220);
  await page.mouse.down();
  for (const [x, y] of [[380, 220], [380, 290], [300, 290]]) await page.mouse.move(frame.x + x, frame.y + y, { steps: 5 });
  await page.mouse.up();
  const lassoed = await painted(app);
  near(lassoed - rect, 80 * 70, 500, "the lasso fills what it went around");
  await app.locator("#invert").click();
  near(await painted(app), 400 * 300 - lassoed, 1500, "invert marks everything else"); // edge pixels count on both sides
  await page.keyboard.press("Control+z");
  const saved = await strokesSaved(page, app);
  const marks = saved.arguments.strokes.split(";");
  assert.equal(marks.length, 4);
  assert.equal(marks[0], "a:50,50 250,50 250,200 50,200");
  assert.match(marks[1], /^ae:200,125 /);
  assert.match(marks[2], /^a:\d+,\d+ /);
  assert.match(marks[3], /^a:300,220 .* 300,290$/);
});

await scenario("Shift draws a straight line; the right button erases", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await page.keyboard.down("Shift");
  await page.mouse.move(frame.x + 50, frame.y + 50);
  await page.mouse.down();
  await page.mouse.move(frame.x + 200, frame.y + 250, { steps: 4 });
  await page.mouse.move(frame.x + 350, frame.y + 60, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const line = await painted(app);
  await page.mouse.move(frame.x + 200, frame.y + 55);
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  assert.ok((await painted(app)) < line, "the right button took paint away");
  const saved = await strokesSaved(page, app);
  assert.match(saved.arguments.strokes, /^(\d+):50,50 350,60;\1e:200,55$/);
});

await scenario("regions: add, rename, hide, delete, and one line each when saved", {
  toolResult: meta(config({ regions: { names: ["hair"], max: 3 } })),
}, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  const names = () => app.locator(".region span").allTextContents();
  assert.deepEqual(await names(), ["hair"]);
  assert.equal(await app.locator(".region .bin").count(), 0, "the only region cannot be deleted");
  await drag(page, at(frame, 60, 60), at(frame, 160, 60));
  const hair = await painted(app);
  await app.locator("#add-region").click();
  await drag(page, at(frame, 60, 200), at(frame, 160, 200));
  const both = await painted(app);
  assert.ok(both > hair);
  // The eraser only reaches the region being painted.
  await tool(app, "eraser");
  await drag(page, at(frame, 60, 60), at(frame, 160, 60));
  assert.equal(await painted(app), both, "the eraser left the other region alone");
  await page.keyboard.press("Control+z");
  await app.locator(".region").nth(1).locator("span").dblclick();
  await page.keyboard.type("coat");
  await page.keyboard.press("Enter");
  assert.deepEqual(await names(), ["hair", "coat"]);
  await app.locator(".region").nth(0).locator(".eye").click();
  assert.equal(await painted(app), both - hair, "a hidden region is not shown");
  await app.locator(".region").nth(0).locator(".eye").click();
  await app.locator("#add-region").click();
  assert.equal(await app.locator("#add-region").isHidden(), true, "no more than regions.max");
  const saved = await strokesSaved(page, app);
  assert.match(saved.arguments.strokes, /^hair=\d+:60,60[^\n]* 160,60\ncoat=\d+:60,200[^\n]* 160,200$/);
  await app.locator(".region").nth(1).locator(".bin").click();
  assert.deepEqual(await names(), ["hair", "Region 3"]);
  assert.equal(await painted(app), hair, "its paint went with it");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await names(), ["hair", "coat", "Region 3"]);
});

await scenario("offers only the tools the config picks, with its brush", {
  toolResult: meta(config({ tools: ["lasso", "brush"], brush: { size: 20, min: 10, max: 30 } })),
}, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  assert.deepEqual(await app.locator("#rail [data-tool]").evaluateAll((all) => all.map((b) => b.dataset.tool)), ["lasso", "brush"]);
  assert.equal(await app.locator("#tool-name").textContent(), "Lasso", "the first one is selected");
  await app.locator("#title").click(); // the keys go to the page once it has the focus
  await page.keyboard.press("b");
  assert.equal(await app.locator("#tool-name").textContent(), "Brush");
  assert.equal(await app.locator("#size").inputValue(), "20");
  await page.keyboard.press("]");
  assert.equal(await app.locator("#size").inputValue(), "21");
  await page.keyboard.press("e");
  assert.equal(await app.locator("#tool-name").textContent(), "Brush", "a key of a tool that is not offered does nothing");
});

await scenario("the brush and the eraser each keep their size", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  const size = () => app.locator("#size").inputValue();
  const set = (value) => app.locator("#size").evaluate((input, v) => { input.value = v; input.dispatchEvent(new Event("input")); }, String(value));
  const brush = await size();
  await tool(app, "eraser");
  assert.equal(await size(), brush, "on a mask the eraser starts as the brush");
  await set(8);
  await tool(app, "brush");
  assert.equal(await size(), brush, "the brush kept its own");
  await drag(page, at(frame, 50, 50), at(frame, 150, 50));
  await page.keyboard.down("Alt");
  await drag(page, at(frame, 100, 50), at(frame, 100, 50));   // Alt erases at the brush's size
  await page.keyboard.up("Alt");
  await tool(app, "eraser");
  assert.equal(await size(), "8");
  await page.mouse.move(frame.x + 60, frame.y + 200);
  near((await box(app, "#ring")).width, 8, 1, "the ring is the eraser's");
  await drag(page, at(frame, 60, 50), at(frame, 60, 50));
  const saved = await strokesSaved(page, app);
  assert.equal(saved.arguments.strokes.replace(/:[^;]*/g, ""), `${brush};${brush}e;8e`);
});

await scenario("on a sketch the eraser starts wide and outlined shapes follow the pen", {
  toolResult: meta({ version: 1, mode: "sketch", width: 640, height: 480, saveTool: { name: "save_sketch" } }),
}, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await app.locator("#title").click();
  await page.keyboard.press("]");
  assert.equal(await app.locator("#size").inputValue(), "6");
  await tool(app, "eraser");
  assert.equal(await app.locator("#size").inputValue(), "24");
  assert.equal(await app.locator("#size").getAttribute("max"), "160");
  await tool(app, "ellipse");
  assert.equal(await app.locator("#size").inputValue(), "6", "a shape shows the pen's size");
  await drag(page, at(frame, 50, 50), at(frame, 150, 120));
  const saved = await strokesSaved(page, app);
  assert.match(saved.arguments.strokes, /^6:/);
});

await scenario("narrow, as on a phone: every tool and Done stay in reach", { narrow: true, toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  // Done comes with the first touch: this browser says it has a mouse as well.
  const sheet = await box(app);
  await page.touchscreen.tap(sheet.x + 40, sheet.y + 40);
  for (const selector of ["#done", "#undo", "[data-tool=brush]", "[data-tool=move]", "#size"]) {
    const place = await box(app, selector);
    assert.ok(place && place.x >= 0 && place.x + place.width <= 390, `${selector} is inside the window`);
  }
  await app.locator("#undo").tap();
  await app.locator("#done").tap();
  await app.locator("#status", { hasText: "Paint an area first." }).waitFor();
  const frame = await box(app);
  near(frame.width / frame.height, 4 / 3, 0.01, "shape kept");
  await drag(page, at(frame, 40, 40), at(frame, 120, 60));
  assert.ok((await painted(app)) > 0);
});

await scenario("a stroke that runs off the picture is kept within reach and still saves", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await drag(page, at(frame, 300, 150), at(frame, 700, 150));   // far past the right edge
  const saved = await strokesSaved(page, app);
  const [size, points] = saved.arguments.strokes.split(":");
  const last = points.split(" ").pop().split(",").map(Number);
  assert.ok(last[0] <= 400 + Number(size) / 2 + 1, `the stroke ends at the edge: ${last}`);
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
});

await scenario("the bucket fills on release, not when a pinch begins; a scribble with the lasso is nothing", { touch: true, toolResult: meta(config()) }, async ({ page, app, context }) => {
  await app.locator("#app").waitFor();
  const frame = await box(app);
  await tool(app, "fill");
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map(([x, y], id) => ({ x: frame.x + x, y: frame.y + y, id })) });
  await touch("touchStart", [[150, 150]]);
  await touch("touchStart", [[150, 150], [250, 150]]);
  await touch("touchMove", [[110, 150], [300, 150]]);
  await touch("touchEnd", []);
  assert.equal(await painted(app), 0, "the pinch filled nothing");
  assert.equal(await app.locator("#undo").isDisabled(), true);
  await tool(app, "lasso");
  await touch("touchStart", [[100, 100]]);
  await touch("touchMove", [[120, 100]]);
  await touch("touchMove", [[140, 100]]);
  await touch("touchEnd", []);
  assert.equal(await app.locator("#undo").isDisabled(), true, "a straight scribble is not an area");
  await tool(app, "fill");
  await touch("touchStart", [[150, 150]]);
  await touch("touchEnd", []);
  assert.ok((await painted(app)) > 100000, "a tap fills");
});

const colourOf = (app, selector) => app.locator(selector).evaluate((element) => {
  const probe = document.createElement("canvas").getContext("2d");
  probe.fillStyle = getComputedStyle(element).backgroundColor;
  probe.fillRect(0, 0, 1, 1);
  return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(",");
});

await scenario("is light in a light chat and dark in a dark one, and follows a change", {
  toolResult: meta(config()), context: { theme: "light" },
}, async ({ page, app }) => {
  await app.locator("#paint").waitFor();
  assert.equal(await colourOf(app, "#top"), "255,255,255");
  await page.evaluate(() => window.changeContext({ theme: "dark" }));
  await page.waitForFunction(() => document.getElementById("app").contentDocument.documentElement.dataset.theme === "dark");
  assert.equal(await colourOf(app, "#top"), "30,31,34");
});

await scenario("takes the chat's own colours for the bars, and gives them back when they go", {
  toolResult: meta(config()),
  context: { theme: "dark", styles: { variables: {
    "--color-background-primary": "light-dark(#ffffff, #30302e)", "--color-text-primary": "light-dark(#141413, #faf9f5)" } } },
}, async ({ page, app }) => {
  await app.locator("#paint").waitFor();
  assert.equal(await colourOf(app, "#top"), "48,48,46");
  assert.equal(await colourOf(app, "#side"), "48,48,46");
  await page.evaluate(() => window.changeContext({ theme: "light" }));
  await page.waitForFunction(() => document.getElementById("app").contentDocument.documentElement.dataset.theme === "light");
  assert.equal(await colourOf(app, "#top"), "255,255,255", "light-dark() follows the theme");
  await page.evaluate(() => window.changeContext({ styles: { variables: { "--color-background-primary": "#123456" } } }));
  await page.waitForFunction(() => !document.getElementById("app").contentDocument.documentElement.style.getPropertyValue("--color-background-primary"));
  assert.equal(await colourOf(app, "#top"), "255,255,255", "a background without its text is not taken");
});

await scenario("follows the system when the chat says nothing about its look", {
  toolResult: meta(config()), scheme: "light",
}, async ({ app }) => {
  await app.locator("#paint").waitFor();
  assert.equal(await colourOf(app, "#top"), "255,255,255");
});

await scenario("shows no dark corners in a light chat on a dark system", {
  toolResult: meta(config()), scheme: "dark", context: { theme: "light" },
}, async ({ page, app }) => {
  await app.locator("#paint").waitFor();
  const box = await page.locator("iframe").boundingBox();
  const pixel = (x, y) => page.screenshot({ clip: { x: box.x + x, y: box.y + y, width: 1, height: 1 } });
  const inside = await pixel(8, 24);
  for (const [x, y] of [[0, 0], [box.width - 1, 0], [0, box.height - 1], [box.width - 1, box.height - 1]]) {
    assert.ok((await pixel(x, y)).equals(inside), `the corner at ${x},${y} has the bar's colour`);
  }
});

await scenario("says what went wrong when the tool failed or sent no config", {
  toolResult: { isError: true, content: [{ type: "text", text: "that image is gone" }] },
}, async ({ app }) => {
  await app.locator("#status.error", { hasText: "that image is gone" }).waitFor();
  assert.equal(await app.locator("#app").isHidden(), true);
});

// ---- Picture mode: the user gives a picture, the page shrinks it and hands it over ----

// The server a `saveUrl` points at. It keeps what is posted to it, and refuses under /refuse.
const posts = [];
const web = createServer((request, response) => {
  // The page in a chat program's frame has no origin, and its POST is asked about first.
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type" };
  if (request.method === "OPTIONS") return void response.writeHead(204, cors).end();
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    posts.push({ path: request.url, method: request.method, type: request.headers["content-type"], body: Buffer.concat(chunks) });
    const refused = request.url.startsWith("/refuse");
    response.writeHead(refused ? 413 : 200, { ...cors, "Content-Type": "application/json" });
    response.end(JSON.stringify(refused ? { error: "This server takes no picture today." } : { message: "Picture stored." }));
  });
});
await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
const webUrl = `http://127.0.0.1:${web.address().port}`;
// An address nothing answers at: a port that was open a moment ago.
const closed = createServer();
await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
const goneUrl = `http://127.0.0.1:${closed.address().port}/gone`;
await new Promise((resolve) => closed.close(resolve));

// Pictures are made and looked at in a page of their own.
const studio = await browser.newPage();
/** A PNG whose left half is one colour and right half another; "transparent" is a colour too. */
const png = async (width, height, left, right) => Buffer.from(await studio.evaluate(([width, height, left, right]) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  for (const [colour, x] of [[left, 0], [right, width / 2]]) {
    if (colour === "transparent") continue;
    ctx.fillStyle = colour;
    ctx.fillRect(x, 0, width / 2, height);
  }
  return canvas.toDataURL("image/png").split(",")[1];
}, [width, height, left, right]), "base64");
/** A JPEG of 300 by 100 whose EXIF says to show it turned a quarter: upright it is 100 by 300. */
const turnedJpeg = async () => {
  const plain = Buffer.from(await studio.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 300, height: 100 });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#00f";
    ctx.fillRect(0, 0, 300, 100);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }), "base64");
  const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]; // orientation 6
  const exif = Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
  return Buffer.concat([plain.subarray(0, 2), exif, plain.subarray(2)]);
};
const STARTS = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47] };
/** What a file the page sent is: its size, and its colour (red, green, blue, alpha) at each of `points`. */
const look = async (file, type, points = []) => {
  assert.deepEqual([...file.subarray(0, STARTS[type].length)], STARTS[type], `it is an ${type} file`);
  return await studio.evaluate(async ([base64, type, points]) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:${type};base64,${base64}`)).blob(), { premultiplyAlpha: "none" });
    const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, colours: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]) };
  }, [file.toString("base64"), type, points]);
};
/** The same for what the save tool got: `{ mimeType, data }`. */
const lookAt = (picture, points) => {
  assert.deepEqual(Object.keys(picture).sort(), ["data", "mimeType"]);
  assert.match(picture.data, BASE64, "base64 with no data: in front");
  return look(Buffer.from(picture.data, "base64"), picture.mimeType, points);
};
const colour = (actual, expected, what) => expected.forEach((value, index) => near(actual[index], value, 12, `${what}: ${actual}`));

const pictureConfig = (extra = {}) => ({
  version: 1, mode: "picture", maxWidth: 320, maxHeight: 320,
  saveTool: { name: "save_picture", arguments: { picture_id: "p1" } }, ...extra,
});
const give = (app, buffer, name = "photo.png", mimeType = "image/png") => app.locator("#file").setInputFiles({ name, mimeType, buffer });
const callsOf = (page, name) => page.evaluate((call) => window.calls.filter((made) => made === call).length, `tools/call:${name}`);
const postsTo = (path) => posts.filter((post) => post.path === path);
const BASE64 = /^[A-Za-z0-9+/]+=*$/;
const lastSaved = (page) => page.evaluate(() => window.saved.arguments.picture);

await scenario("picture: a file is shrunk to the box and posted to saveUrl, and the save tool is not called", {
  toolResult: meta(pictureConfig({ saveUrl: `${webUrl}/store/a`, labels: { hint: "Give the photo to work on." } })), sandbox: true,
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  assert.equal(await app.locator("#status").innerText(), "Give the photo to work on.");
  assert.equal(await app.locator("#app").isHidden(), true, "there are no drawing tools");
  assert.equal(await app.locator("#given").isHidden(), true);
  assert.equal(await app.locator("#file").getAttribute("accept"), "image/png,image/jpeg,image/webp");
  await give(app, await png(800, 600, "#f00", "#00f"));
  await app.locator("#status", { hasText: "Picture stored." }).waitFor();
  assert.equal(await app.locator("#given").isVisible(), true, "the picture is shown");
  const [post, ...more] = postsTo("/store/a");
  assert.equal(more.length, 0, "it is posted once");
  assert.deepEqual([post.method, post.type], ["POST", "image/jpeg"]);
  const sent = await look(post.body, "image/jpeg", [[80, 120], [240, 120]]);
  assert.deepEqual([sent.width, sent.height], [320, 240], "shrunk to fit the box, shape kept");
  colour(sent.colours[0], [255, 0, 0], "left half");
  colour(sent.colours[1], [0, 0, 255], "right half");
  assert.equal(await callsOf(page, "save_picture"), 0, "the save tool is not called");
});

await scenario("picture: one with something transparent in it is posted as a PNG, shrunk all the same", {
  toolResult: meta(pictureConfig({ saveUrl: `${webUrl}/store/png` })), sandbox: true,
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await png(800, 400, "transparent", "#00f"));
  await app.locator("#status", { hasText: "Picture stored." }).waitFor();
  const [post] = postsTo("/store/png");
  assert.equal(post.type, "image/png");
  const sent = await look(post.body, "image/png", [[80, 80], [240, 80]]);
  assert.deepEqual([sent.width, sent.height], [320, 160]);
  assert.equal(sent.colours[0][3], 0, "the transparent half");
  colour(sent.colours[1], [0, 0, 255, 255], "the painted half");
  assert.equal(await callsOf(page, "save_picture"), 0);
});

await scenario("picture: where the frame may not connect to saveUrl, the save tool gets the picture as base64", {
  toolResult: meta(pictureConfig({ saveUrl: `${webUrl}/store/b`, pictureArgument: "photo" })), sandbox: true, csp: "connect-src 'none'",
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await png(800, 600, "#f00", "#00f"));
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
  assert.equal(postsTo("/store/b").length, 0, "nothing reached the server");
  const saved = await page.evaluate(() => window.saved);
  assert.equal(saved.name, "save_picture");
  assert.deepEqual(Object.keys(saved.arguments).sort(), ["photo", "picture_id"]);
  assert.equal(saved.arguments.picture_id, "p1");
  assert.equal(saved.arguments.photo.mimeType, "image/jpeg", "nothing in it is transparent");
  const sent = await lookAt(saved.arguments.photo);
  assert.deepEqual([sent.width, sent.height], [320, 240]);
});

await scenario("picture: where nothing answers at saveUrl, the save tool is called too", {
  toolResult: meta(pictureConfig({ saveUrl: goneUrl })),
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await png(800, 600, "#f00", "#00f"));
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
  assert.equal((await lookAt(await lastSaved(page))).width, 320);
  assert.equal(await callsOf(page, "save_picture"), 1);
});

await scenario("picture: a refusal from saveUrl is shown, and the save tool is not called instead", {
  toolResult: meta(pictureConfig({ saveUrl: `${webUrl}/refuse/c` })),
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await png(800, 600, "#f00", "#00f"));
  await app.locator("#status.error", { hasText: "Could not save: This server takes no picture today." }).waitFor();
  assert.equal(postsTo("/refuse/c").length, 1);
  assert.equal(await callsOf(page, "save_picture"), 0);
});

await scenario("picture: a file that is not a picture is refused", { toolResult: meta(pictureConfig()) }, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, Buffer.from("not a picture"), "notes.txt", "text/plain");
  await app.locator("#status.error", { hasText: "That is not a picture" }).waitFor();
  await give(app, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "drawing.svg", "image/svg+xml");
  await app.locator("#status.error", { hasText: "PNG, JPEG or WebP" }).waitFor();
  await give(app, Buffer.from("these bytes are no PNG"), "broken.png");
  await app.locator("#status.error", { hasText: "Could not read that picture" }).waitFor();
  assert.equal(await app.locator("#given").isHidden(), true);
  assert.equal(await callsOf(page, "save_picture"), 0, "nothing was sent");
});

await scenario("picture: the one already stored is shown as the page opens", {
  toolResult: meta(pictureConfig({ image })),
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "This is the picture you gave" }).waitFor();
  assert.equal(await app.locator("#given").isVisible(), true);
  assert.equal(await app.locator("#given").getAttribute("src"), `data:image/png;base64,${PIXEL}`);
  assert.equal(await app.locator("#choose").innerText(), "Choose another");
  assert.equal(await page.evaluate(() => window.calls.some((call) => call.startsWith("tools/call"))), false, "showing it saves nothing");
});

await scenario("picture: the stored one is fetched with imageTool when _meta is dropped", {
  toolResult: { content: [{ type: "text", text: JSON.stringify({ "mcp-canvas": pictureConfig({ imageTool: { name: "canvas_image" } }) }) }] },
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "This is the picture you gave" }).waitFor();
  assert.match(await app.locator("#given").getAttribute("src"), /^data:image\/png;base64,/);
  assert.equal(await callsOf(page, "canvas_image"), 1);
});

await scenario("picture: an imageTool that fails is left out, and a save that fails is said", {
  toolResult: meta(pictureConfig({ imageTool: { name: "given_picture" } })),
  saveAnswer: { isError: true, content: [{ type: "text", text: "the disk is full" }] },
}, async ({ page, app }) => {
  await app.locator("#status", { hasText: "Choose a picture, or paste or drop one here." }).waitFor();
  assert.equal(await callsOf(page, "given_picture"), 1);
  assert.equal(await app.locator("#given").isHidden(), true);
  assert.equal(await app.locator("#status.error").count(), 0, "nothing is said about it");
  await give(app, await png(100, 100, "#f00", "#00f"));
  await app.locator("#status.error", { hasText: "Could not save: the disk is full" }).waitFor();
});

await scenario("picture: a second one is saved again; a small one is not enlarged, and what is transparent stays so, in a PNG", {
  toolResult: meta(pictureConfig({ labels: { saved: "Got it." } })),
  saveAnswer: { content: [{ type: "text", text: "{}" }] },
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await png(800, 600, "#f00", "#00f"));
  await page.waitForFunction(() => window.calls.filter((call) => call === "tools/call:save_picture").length === 1);
  await app.locator("#status", { hasText: "Got it." }).waitFor();
  const first = await lastSaved(page);
  assert.equal(first.mimeType, "image/jpeg");
  await give(app, await png(200, 100, "transparent", "#0a0"));
  await page.waitForFunction(() => window.calls.filter((call) => call === "tools/call:save_picture").length === 2);
  await app.locator("#status", { hasText: "Got it." }).waitFor();
  const second = await lastSaved(page);
  assert.equal(second.mimeType, "image/png");
  const sent = await lookAt(second, [[50, 50], [150, 50]]);
  assert.deepEqual([sent.width, sent.height], [200, 100], "its own size");
  assert.equal(sent.colours[0][3], 0, "the transparent half");
  colour(sent.colours[1], [0, 170, 0, 255], "the painted half");
  const shown = await app.locator("#given").evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  assert.deepEqual(shown, [200, 100], "the second picture replaced the first on the page");
});

await scenario("picture: turned the way its EXIF says", { toolResult: meta(pictureConfig()) }, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await give(app, await turnedJpeg(), "photo.jpg", "image/jpeg");
  await page.waitForFunction(() => window.saved !== null);
  const sent = await lookAt(await lastSaved(page));
  assert.deepEqual([sent.width, sent.height], [100, 300]);
});

await scenario("picture: pasted or dropped, it is taken the same way", { toolResult: meta(pictureConfig()) }, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  const hand = (how, bytes, type) => app.locator("body").evaluate((body, [how, bytes, type]) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "photo", { type }));
    body.dispatchEvent(how === "paste"
      ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true })
      : new DragEvent("drop", { dataTransfer: data, bubbles: true }));
  }, [how, [...bytes], type]);
  await hand("paste", await png(640, 320, "#f00", "#00f"), "image/png");
  await page.waitForFunction(() => window.calls.filter((call) => call === "tools/call:save_picture").length === 1);
  assert.equal((await lookAt(await lastSaved(page))).height, 160);
  await hand("drop", await png(320, 640, "#f00", "#00f"), "image/png");
  await page.waitForFunction(() => window.calls.filter((call) => call === "tools/call:save_picture").length === 2);
  assert.equal((await lookAt(await lastSaved(page))).width, 160);
  await hand("drop", Buffer.from("words"), "text/plain");
  await app.locator("#status.error", { hasText: "That is not a picture" }).waitFor();
});

await scenario("picture, narrow as on a phone: the picture and the button fit, and the chat is told the height", {
  narrow: true, toolResult: meta(pictureConfig({ maxWidth: 2048, maxHeight: 2048 })),
}, async ({ page, app }) => {
  await app.locator("#give").waitFor();
  await page.waitForFunction(() => document.getElementById("app").offsetHeight < 200);
  near((await page.locator("iframe").boundingBox()).height, (await box(app, "#give")).height, 1, "before a picture the frame is only as tall as the button and the hint");
  await give(app, await png(1600, 1200, "#f00", "#00f"));
  await app.locator("#status", { hasText: "Area saved." }).waitFor();
  await page.waitForFunction(() => document.getElementById("app").offsetHeight > 300);
  const outer = await page.locator("iframe").boundingBox();
  for (const selector of ["#given", "#choose", "#status"]) {
    const place = await box(app, selector);
    assert.ok(place && place.x >= 0 && place.x + place.width <= 390, `${selector} is inside the window`);
    assert.ok(place.y + place.height <= outer.y + outer.height + 1, `${selector} is inside the frame the chat sized`);
  }
  const shown = await box(app, "#given");
  near(shown.width / shown.height, 4 / 3, 0.01, "shape kept");
  near(outer.height, (await box(app, "#give")).height, 1, "the frame is as tall as what is in it");
});

await studio.close();
web.close();
await browser.close();
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
