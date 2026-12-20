// Functional tests from instruction.md §15 against local fixture pages.
import { expect, test } from "@playwright/test";
import { join } from "node:path";
import {
  OUT_DIR,
  anyDownload,
  captureIs,
  centerOf,
  downloadZip,
  floatingFrame,
  floatingPresent,
  getCapture,
  launch,
  openSidePanel,
  overlayPresent,
  pickAt,
  startInspecting,
  startServers,
  tabIdFor,
  unzipTo,
  waitForCapture,
  type Harness,
  type Servers,
} from "./harness";

let h: Harness;
let s: Servers;

test.beforeAll(async () => {
  s = await startServers();
  h = await launch();
  await h.context.grantPermissions(["clipboard-read", "clipboard-write"]);
});
test.afterAll(async () => {
  await h?.close();
  await s?.close();
});

test("inspect, select, navigate hierarchy, copy, export (fixture page)", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/sample.html`);
  const tabId = await tabIdFor(h, page);
  const panel = await openSidePanel(h, tabId);

  // 1. Start inspection: overlay is injected.
  await startInspecting(panel, page);

  // 2. Hover highlights and 3. click selects without activating page click handlers.
  const btn = await centerOf(page, ".cta");
  await pickAt(page, btn.x, btn.y);
  let cap = await waitForCapture(h, tabId);
  expect(cap.element.tagName).toBe("button");
  expect(await page.evaluate(() => (window as unknown as { __pageClicks?: number }).__pageClicks)).toBeUndefined();
  expect(page.url()).toBe(`${s.origin}/sample.html`); // onclick navigation did not run
  expect(cap.element.html).not.toContain("onclick");
  expect(cap.behavior.some((b) => b.kind === "inline-handler")).toBe(true);

  // 4. Inspect parent / child.
  await panel.bringToFront();
  await panel.getByRole("button", { name: "Inspect parent" }).click();
  cap = await waitForCapture(h, tabId, cap.id);
  expect(await captureIs(page, cap, "#card")).toBe(true);
  await panel.getByRole("button", { name: "Inspect child" }).click();
  const child = await waitForCapture(h, tabId, cap.id);
  expect(child.element.tagName).toBe("button"); // remembered path back down
  await panel.getByRole("button", { name: "Inspect parent" }).click();
  cap = await waitForCapture(h, tabId, child.id);
  expect(cap.element.id).toBe("card");

  // Capture content checks on the card.
  expect(cap.element.html).not.toContain("hunter2"); // password masked
  expect(cap.styles.computedCss).toContain(`.${cap.rootClass} {`);
  expect(cap.styles.computedCss).toContain("display: grid;");
  expect(cap.styles.computedCss).toMatch(/::before \{\n\s+content: "★ ";/);
  expect(cap.styles.sourceRules.map((r) => r.selector)).toEqual(expect.arrayContaining([".card", ".card:hover", ".title", ".cta:hover"]));
  expect(cap.styles.interactionCss).toContain(":hover");
  expect(cap.styles.sourceCss.join("\n")).toContain("@media (max-width: 600px)");
  // 10. Transitions + accessible keyframes, 11. Web Animations API.
  expect(cap.animations.find((a) => a.source === "css" && a.name === "spin")?.cssText).toContain("@keyframes spin");
  expect(cap.animations.some((a) => a.source === "css-transition" && a.name === "transform")).toBe(true);
  expect(cap.animations.some((a) => a.source === "web-animations-api" && a.keyframes?.length === 2)).toBe(true);
  expect(cap.keyframesCss.join("\n")).not.toContain("unused-kf");
  expect(cap.styles.fontFaces.join("\n")).toContain("/fonts/demo.woff2");

  // Inspect view: summary + breadcrumb.
  await expect(panel.locator(".elhead .chip")).toHaveText("article#card.card");
  await expect(panel.getByText("Typography")).toBeVisible();
  expect(cap.element.summary).toMatchObject({ fontSize: "16px", display: "grid", padding: ["24px", "24px", "24px", "24px"] });

  // 5/6. Copy HTML, Copy HTML + CSS (Code section).
  await panel.getByRole("button", { name: "HTML", exact: true }).click();
  await panel.getByRole("button", { name: "Copy HTML", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("Copied HTML");
  let clip = await panel.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain('<article class="card');
  expect(clip).not.toContain("<style>");
  await panel.getByRole("button", { name: "HTML + CSS", exact: true }).click();
  await panel.getByRole("button", { name: "Copy HTML + CSS", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("Copied HTML + CSS");
  clip = await panel.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain("<style>");
  expect(clip).toContain(`.${cap.rootClass}`);
  expect(clip).toContain("GENERATED RECONSTRUCTION CODE"); // card has aria-expanded/controls
  for (const fmt of ["SCSS", "JSX", "DESIGN.md"]) {
    await panel.getByRole("button", { name: fmt, exact: true }).click();
    await panel.getByRole("button", { name: `Copy ${fmt}`, exact: true }).click();
    const text = await panel.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain(fmt === "SCSS" ? `.${cap.rootClass} {` : fmt === "JSX" ? "className=" : "# Design notes");
  }

  // Element screenshot (PNG download).
  const [shot] = await Promise.all([panel.waitForEvent("download"), panel.getByRole("button", { name: "Screenshot element" }).click()]);
  expect(shot.suggestedFilename()).toMatch(/\.png$/);
  expect(await overlayPresent(page)).toBe(true); // overlay restored after the shot

  // 7/8/9/12. Export ZIP: structure, local assets downloaded + rewritten, cross-origin reported, labelled JS.
  const zipBuf = await downloadZip(panel);
  const dir = join(OUT_DIR, "fixture", "card");
  const { files, zip } = await unzipTo(zipBuf, dir);
  expect(files).toEqual(
    expect.arrayContaining(["index.html", "styles.css", "component.js", "README.md", "capture-metadata.json", "animation/keyframes.css", "animation/web-animations.js"]),
  );
  expect(files).toEqual(expect.arrayContaining(["assets/pixel.png", "assets/badge.svg", "assets/demo.woff2"]));
  const index = await zip.file("element-capture/index.html")!.async("string");
  const styles = await zip.file("element-capture/styles.css")!.async("string");
  expect(index).toContain('src="assets/pixel.png"');
  expect(styles).toContain('url("assets/badge.svg")');
  expect(index).toContain(`${s.remote}/remote.png`); // cross-origin kept as URL
  const meta = JSON.parse(await zip.file("element-capture/capture-metadata.json")!.async("string"));
  const remote = meta.assets.find((a: { url: string }) => a.url === `${s.remote}/remote.png`);
  expect(remote).toMatchObject({ downloaded: false, sameOrigin: false });
  expect(remote.warning).toMatch(/Not downloaded/);
  const js = await zip.file("element-capture/component.js")!.async("string");
  expect(js).toContain("GENERATED RECONSTRUCTION CODE");
  expect(js).toContain("NOT the original JavaScript");

  // Rendered clone looks like the original.
  await page.locator("#card").screenshot({ path: join(dir, "_original.png") });
  const clone = await h.context.newPage();
  await clone.goto(`file://${join(dir, "index.html")}`);
  const cloneBox = await clone.locator(`.${cap.rootClass}`).boundingBox();
  const origBox = await page.locator("#card").boundingBox();
  expect(Math.abs(cloneBox!.width - origBox!.width)).toBeLessThan(2);
  expect(Math.abs(cloneBox!.height - origBox!.height)).toBeLessThan(6);
  await clone.locator(`.${cap.rootClass}`).screenshot({ path: join(dir, "_clone.png") });
  await clone.close();

  // 13. Export without JavaScript: select the title only.
  await panel.getByRole("button", { name: "Pick element" }).click();
  const title = await centerOf(page, ".title");
  await pickAt(page, title.x, title.y);
  const titleCap = await waitForCapture(h, tabId, cap.id);
  expect(titleCap.element.tagName).toBe("h2");
  // Breadcrumb: last crumb is the direct parent (article#card).
  await panel.locator(".crumbs button").last().click();
  const viaCrumb = await waitForCapture(h, tabId, titleCap.id);
  expect(viaCrumb.element.id).toBe("card");
  await panel.getByRole("button", { name: "Inspect child" }).click();
  const backToTitle = await waitForCapture(h, tabId, viaCrumb.id);
  expect(backToTitle.element.tagName).toBe("h2");
  const titleZip = await unzipTo(await downloadZip(panel), join(OUT_DIR, "fixture", "title"));
  expect(titleZip.files).not.toContain("component.js");
  expect(titleZip.files).toContain("index.html");

  // Clear selection.
  await panel.getByRole("button", { name: "Clear selection" }).click();
  await expect(panel.getByText("No element captured for this tab yet.")).toBeVisible();

  // 15. Overlays removed after stop and after navigation.
  await panel.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => overlayPresent(page)).toBe(false);
  await startInspecting(panel, page);
  await page.goto(`${s.origin}/plain.html`);
  expect(await overlayPresent(page)).toBe(false);
  await panel.close();
  await page.close();
});

test("page with no accessible stylesheet rules (cross-origin CSS only)", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/plain.html`);
  const tabId = await tabIdFor(h, page);
  const panel = await openSidePanel(h, tabId);
  await startInspecting(panel, page);
  const p = await centerOf(page, "#box");
  await pickAt(page, p.x, p.y);
  let cap = await waitForCapture(h, tabId);
  if (cap.element.tagName !== "div") {
    await panel.bringToFront();
    await panel.getByRole("button", { name: "Inspect parent" }).click();
    cap = await waitForCapture(h, tabId, cap.id);
  }
  expect(cap.element.id).toBe("box");
  expect(cap.styles.sourceRules).toHaveLength(0);
  expect(cap.styles.inaccessibleStylesheets).toEqual([`${s.remote}/remote.css`]);
  expect(cap.styles.warnings.join(" ")).toMatch(/could not be read/);
  // Computed CSS still reconstructs the cross-origin styling.
  expect(cap.styles.computedCss).toContain("background-color: rgb(240, 240, 255);");
  expect(cap.styles.computedCss).toContain("border: 1px solid rgb(0, 0, 200);");
  const { files } = await unzipTo(await downloadZip(panel), join(OUT_DIR, "fixture", "plain"));
  expect(files).toEqual(["README.md", "capture-metadata.json", "index.html", "styles.css"]);
  expect(await getCapture(h, tabId)).not.toBeNull();
});

test("Clone tab pops out to the floating panel and clones the page at full width", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/sample.html`);
  const tabId = await tabIdFor(h, page);
  const panel = await openSidePanel(h, tabId);
  await panel.getByRole("tab", { name: "Clone" }).click();
  await expect(panel.getByRole("heading", { name: "Clone Website Code" })).toBeVisible();
  await expect(panel.getByText(/switches to the floating panel/)).toBeVisible();
  const [download] = await Promise.all([anyDownload([page, panel], 120_000), panel.getByRole("button", { name: "Download Code" }).click()]);
  expect(await floatingPresent(page)).toBe(true);
  const frame = await floatingFrame(page);
  const { files, zip } = await unzipTo((await import("node:fs")).readFileSync(await download.path()), join(OUT_DIR, "fixture", "clone-tab"));
  expect(files).toEqual(expect.arrayContaining(["index.html", "styles.css", "assets/pixel.png", "assets/badge.svg"]));
  const meta = JSON.parse(await zip.file("element-capture/capture-metadata.json")!.async("string"));
  expect(meta.element.tagName).toBe("body");
  // Captured at the page's own width (the floating panel overlays, it does not narrow the viewport).
  const width = await page.evaluate(() => document.body.getBoundingClientRect().width);
  expect(Math.abs(meta.element.rect.width - width)).toBeLessThan(1);
  // The floating panel itself is never part of the clone.
  const index = await zip.file("element-capture/index.html")!.async("string");
  expect(index).not.toContain("wec-floating-root");
  expect(index).not.toContain("sidepanel.html");
  await expect(frame.getByRole("status")).toContainText("Saved");
  expect(await page.evaluate(() => (window as unknown as { __pageClicks?: number }).__pageClicks)).toBeUndefined();
  await panel.close();
  await page.close();
});

test("Assets and Styles tabs show the whole page; no Scripts tab or limits", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/sample.html`);
  const tabId = await tabIdFor(h, page);
  const panel = await openSidePanel(h, tabId);
  await expect(panel.getByRole("tab", { name: "Scripts" })).toHaveCount(0);

  // Assets: page-wide (no element selected), hover a tile to download it.
  await panel.getByRole("tab", { name: /Assets/ }).click();
  const grid = panel.locator(".asset-grid");
  await expect(grid.locator(".asset-name", { hasText: "pixel.png" })).toBeVisible({ timeout: 15_000 });
  for (const name of ["badge.svg", "demo.woff2", "remote.png"]) await expect(grid.locator(".asset-name", { hasText: name })).toBeVisible();
  await expect(grid.locator(".asset", { hasText: "inline svg" })).toHaveCount(1);
  await panel.getByRole("button", { name: /^Fonts/ }).click();
  await expect(grid.locator(".asset")).toHaveCount(1);
  await panel.getByRole("button", { name: /^All/ }).click();
  const tile = grid.locator(".asset", { hasText: "pixel.png" });
  const dl = tile.getByRole("button", { name: "Download pixel.png" });
  // Download control only appears on hover.
  await panel.mouse.move(0, 0);
  expect(await dl.evaluate((el) => getComputedStyle(el.closest(".asset-hover")!).opacity)).toBe("0");
  await tile.hover();
  await expect.poll(() => dl.evaluate((el) => getComputedStyle(el.closest(".asset-hover")!).opacity)).toBe("1");
  await expect(dl).toBeVisible();
  const [download] = await Promise.all([panel.waitForEvent("download"), dl.click()]);
  expect(download.suggestedFilename()).toBe("pixel.png");

  // Styles: colors, typography, metadata of the page.
  await panel.getByRole("tab", { name: "Styles" }).click();
  await expect(panel.getByRole("button", { name: /^Colors \(\d+\)/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copy #0071e3" })).toBeVisible(); // .cta background
  await expect(panel.getByRole("button", { name: "Copy #1d1d1f" })).toBeVisible(); // card text
  await expect(panel.getByRole("button", { name: /^Typography \(\d+\)/ })).toBeVisible();
  await expect(panel.locator(".type-list .spec", { hasText: "28px / 600" })).toBeVisible(); // .title
  await expect(panel.locator(".kv dd", { hasText: "WEC sample page" })).toBeVisible();
  await panel.getByRole("button", { name: "Copy #0071e3" }).click();
  expect(await panel.evaluate(() => navigator.clipboard.readText())).toBe("#0071e3");

  // Settings: no limits section.
  await panel.getByRole("button", { name: "Settings" }).click();
  await expect(panel.getByRole("heading", { name: "CSS" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Limits" })).toHaveCount(0);
  await panel.close();
  await page.close();
});

test("floating panel: drag, inspect around it, close", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/sample.html`);
  const tabId = await tabIdFor(h, page);
  // Same steps as the background's "wec/float" (inject, frame the panel page, close the side panel),
  // run from the service worker. Headless Chromium does not route mouse input into the floating
  // frame when the panel page is also open in a separate test tab (the "Pop out" path itself is
  // covered by the Clone test above, which needs no clicks inside the frame).
  await h.sw.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ["content-scripts/inspector.js"] });
    await chrome.tabs.sendMessage(id, { type: "wec/content/float", src: chrome.runtime.getURL(`sidepanel.html?tabId=${id}&mode=floating`) });
  }, tabId);
  await expect.poll(() => floatingPresent(page)).toBe(true);
  const frame = await floatingFrame(page);
  await expect(frame.getByRole("button", { name: "Dock to side panel" })).toBeVisible();
  // Viewport is untouched by the floating panel.
  expect(await page.evaluate(() => innerWidth)).toBe(1440);

  // Drag by the title bar.
  await page.bringToFront();
  const iframe = (await frame.frameElement())!;
  const before = (await iframe.boundingBox())!;
  await page.mouse.move(before.x + 80, before.y - 15);
  await page.mouse.down();
  await page.mouse.move(before.x - 400, before.y + 150, { steps: 8 });
  await page.mouse.up();
  const after = (await iframe.boundingBox())!;
  expect(Math.round(after.x - before.x)).toBe(-480);
  expect(Math.round(after.y - before.y)).toBe(165);

  // Inspect from the floating panel. Headless Chromium does not reliably route mouse input
  // into this extension frame, so in-frame buttons are clicked with dispatched events, and
  // the stacking (panel above the picker's click catcher) is checked by hit-testing.
  await frame.getByRole("button", { name: "Start Inspecting" }).first().dispatchEvent("click");
  await expect.poll(() => page.evaluate(() => !!document.querySelector("wec-inspector-root"))).toBe(true);
  const mid = (await iframe.boundingBox())!;
  expect(
    await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.localName, [mid.x + mid.width / 2, mid.y + mid.height / 2]),
  ).toBe("wec-floating-root");
  await frame.getByRole("tab", { name: "Styles" }).dispatchEvent("click");
  await expect(frame.getByRole("button", { name: /^Colors/ })).toBeVisible({ timeout: 15_000 });
  const btn = await centerOf(page, ".cta");
  await pickAt(page, btn.x, btn.y);
  const cap = await waitForCapture(h, tabId);
  expect(cap.element.tagName).toBe("button");
  expect(cap.element.html).not.toContain("wec-floating-root");

  // Close from its title bar (top-right X).
  const box = (await iframe.boundingBox())!;
  await page.mouse.click(box.x + box.width - 16, box.y - 15);
  await expect.poll(() => floatingPresent(page)).toBe(false);
  await page.close();
});
