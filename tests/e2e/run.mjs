// End-to-end tests of the built page, in a real browser, framed by a stand-in chat
// program. Run `npm run build` first. Needs Playwright with Chromium.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: !!options.touch });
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
const strokesSaved = async (page, app) => {
  await app.locator("#done").click();
  await page.waitForFunction(() => window.saved !== null);
  return await page.evaluate(() => window.saved);
};
const near = (actual, expected, slack, what) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${what}: ${actual}, expected about ${expected}`);

await scenario("opens with the picture, shows the brush ring at its size", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#bar").waitFor();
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
  await app.locator("#bar").waitFor();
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

await scenario("zooms and moves, and strokes stay in canvas pixels", { toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#bar").waitFor();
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
  await app.locator("#move").click();
  await drag(page, { x: frame.x + 100, y: frame.y + 100 }, { x: frame.x + 150, y: frame.y + 150 });
  assert.equal(await painted(app), before, "the Move tool paints nothing");
});

await scenario("takes the whole window where the host offers it", { modes: ["inline", "fullscreen"], toolResult: meta(config()) }, async ({ page, app }) => {
  await app.locator("#bar").waitFor();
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
  await app.locator("#bar").waitFor();
  assert.ok((await page.evaluate(() => window.calls)).includes("tools/call:canvas_image"));
  assert.match(await app.locator("#picture").getAttribute("src"), /^data:image\/png;base64,/);
});

await scenario("sketch: a blank sheet, a pen, no size slider, its own save tool", {
  toolResult: meta({ version: 1, mode: "sketch", width: 640, height: 480, saveTool: { name: "save_sketch", arguments: { sketch_id: "s1" } }, strokesArgument: "lines", labels: { hint: "Draw the pose." } }),
}, async ({ page, app }) => {
  await app.locator("#bar").waitFor();
  assert.equal(await app.locator("#sizing").isHidden(), true);
  assert.equal(await app.locator("#brush").innerText(), "Pen");
  assert.equal(await app.locator("#picture").isHidden(), true);
  assert.equal(await app.locator("#status").innerText(), "Draw the pose.");
  await app.locator("#done").click();
  await app.locator("#status", { hasText: "Draw something first." }).waitFor();
  const frame = await box(app);
  await drag(page, { x: frame.x + 100, y: frame.y + 100 }, { x: frame.x + 200, y: frame.y + 100 });
  const saved = await strokesSaved(page, app);
  assert.equal(saved.name, "save_sketch");
  assert.equal(saved.arguments.sketch_id, "s1");
  assert.match(saved.arguments.lines, /^4:100,100/);
});

await scenario("two fingers pinch and move instead of painting", { touch: true, toolResult: meta(config()) }, async ({ page, app, context }) => {
  await app.locator("#bar").waitFor();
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

await scenario("says what went wrong when the tool failed or sent no config", {
  toolResult: { isError: true, content: [{ type: "text", text: "that image is gone" }] },
}, async ({ app }) => {
  await app.locator("#status.error", { hasText: "that image is gone" }).waitFor();
  assert.equal(await app.locator("#bar").isHidden(), true);
});

await browser.close();
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
