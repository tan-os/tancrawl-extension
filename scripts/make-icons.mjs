// Renders public/icon/{16,32,48,96,128}.png from assets/icon.svg (the
// Launchpoint logo, mirrored to point left). Run after changing the SVG:
//   pnpm icons
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const svg = readFileSync(resolve(root, "assets/icon.svg"), "utf8");
const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

const browser = await chromium.launch({ channel: "chromium" });
try {
  for (const size of [16, 32, 48, 96, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<body style="margin:0;background:transparent"><img src="${dataUrl}" style="display:block;width:${size}px;height:${size}px"></body>`);
    await page.locator("img").evaluate((img) => (img.complete ? null : new Promise((r) => (img.onload = r))));
    await page.screenshot({ path: resolve(root, `public/icon/${size}.png`), omitBackground: true });
    await page.close();
    console.log(`public/icon/${size}.png`);
  }
} finally {
  await browser.close();
}
