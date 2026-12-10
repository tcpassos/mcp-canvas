// Takes the pictures of the page that the README shows, from dist/playground.html.
// Run `npm run playground` first. Needs Playwright with Chromium, as `npm run e2e` does.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const playground = new URL("../dist/playground.html", import.meta.url).href;
const docs = fileURLToPath(new URL("../docs/", import.meta.url));
mkdirSync(docs, { recursive: true });

const browser = await chromium.launch();

/** Opens the playground `width` wide, lets `body` use the canvas, and saves a picture of it. */
async function shot(name, width, height, body) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto(playground);
  const app = page.frameLocator("#app");
  await app.locator("#app").waitFor();
  // Places are given in canvas pixels, whatever size the picture is shown at.
  const tools = async () => {
    const frame = await app.locator("#frame").boundingBox();
    const size = await app.locator("#paint").evaluate((canvas) => canvas.width);
    const at = ([x, y]) => [frame.x + (x * frame.width) / size, frame.y + (y * frame.width) / size];
    const drag = async (points) => {
      await page.mouse.move(...at(points[0]));
      await page.mouse.down();
      for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 6 });
      await page.mouse.up();
    };
    return { at, drag, pick: (id) => app.locator(`[data-tool=${id}]`).click() };
  };
  await body({ page, app, tools });
  await page.waitForTimeout(400);
  await page.locator("#app").screenshot({ path: `${docs}${name}.jpg`, type: "jpeg", quality: 82 });
  await context.close();
  console.log(`docs/${name}.jpg`);
}

const rename = async (page, app, index, name) => {
  await app.locator(".region").nth(index).locator("span").dblclick();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
};
const circle = (cx, cy, r, steps = 14) =>
  Array.from({ length: steps + 1 }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / steps), cy + r * Math.sin((2 * Math.PI * i) / steps)]);

await shot("mask", 1150, 900, async ({ page, app, tools }) => {
  await page.check("#regions");
  await app.locator("#add-region").waitFor();
  const { at, drag, pick } = await tools();
  await drag([[560, 95], [640, 95], [650, 130], [570, 135], [560, 165], [640, 165]]);   // the sun, with the brush
  await app.locator("#add-region").click();
  await pick("lasso");
  await drag(circle(345, 270, 88));                                                       // the tree, with the lasso
  await app.locator("#add-region").click();
  await pick("rect");
  await drag([[40, 470], [300, 560]]);                                                    // a patch of grass
  await rename(page, app, 0, "sun");
  await rename(page, app, 1, "tree");
  await rename(page, app, 2, "grass");
  await pick("brush");
  await page.mouse.move(...at([520, 330]));
});

await shot("sketch", 1150, 1100, async ({ page, app, tools }) => {
  await page.selectOption("#mode", "sketch");
  await app.locator("#title", { hasText: "Sketch" }).waitFor();
  // The sample picture goes under the sheet, as a picture the user pasted would.
  await app.locator("body").evaluate(async (_, source) => {
    const bytes = Uint8Array.from(atob(source.data), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "reference.jpg", { type: source.mimeType }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }));
  }, await page.evaluate(() => ({ data: picture.data, mimeType: picture.mimeType })));
  await app.locator("#reference-row").waitFor();
  const { at, drag, pick } = await tools();
  // The sample is 768 x 576 in the middle of a 768 x 768 sheet: 96 pixels lower than in the mask.
  await drag([[0, 516], [130, 488], [260, 468], [384, 460], [510, 468], [640, 492], [768, 536]]);  // the hill
  await drag([[345, 526], [345, 446]]);                                                            // the trunk
  await pick("ellipse");
  await page.keyboard.down("Shift");
  await drag([[265, 286], [425, 446]]);                                                            // the crown
  await drag([[540, 166], [660, 286]]);                                                            // the sun
  await page.keyboard.up("Shift");
  await pick("brush");
  await page.mouse.move(...at([600, 640]));
});

await shot("phone", 440, 900, async ({ app, tools }) => {
  const { drag } = await tools();
  await app.locator("#app").waitFor();
  await drag([[560, 95], [640, 95], [650, 130], [570, 135], [560, 165], [640, 165]]);
  // Drawn here with a mouse, which needs no Done; a finger on a phone gets the button.
  await app.locator("#done").evaluate((done) => { done.hidden = false; });
});

await browser.close();
