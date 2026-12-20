// Produces UI screenshots (hover card + side panel) in test-output/screens/.
import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT_DIR, anyDownload, floatingFrame, launch, openSidePanel, pickAt, startInspecting, tabIdFor, unzipTo, waitForCapture } from "./harness";

test("hover card and side panel screenshots (apple.com)", async () => {
  const dir = join(OUT_DIR, "screens");
  mkdirSync(dir, { recursive: true });
  const h = await launch();
  try {
    const page = await h.context.newPage();
    await page.goto("https://www.apple.com/", { waitUntil: "load" });
    const tabId = await tabIdFor(h, page);
    const panel = await openSidePanel(h, tabId);
    await panel.setViewportSize({ width: 680, height: 1130 });
    await startInspecting(panel, page);
    await page.bringToFront();
    // Hover the hero headline: the card should show font, size, colors, spacing.
    const box = (await page.locator("main section.section-hero h2, main section.section-hero .headline").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(dir, "hover-card.png") });
    // Click the first hero tile link and show the panel.
    const tile = (await page.locator("main section.section-hero a.tile-link, main section.section-hero .tile-wrapper a").first().boundingBox())!;
    await pickAt(page, tile.x + 30, tile.y + Math.min(tile.height - 20, 600));
    const cap = await waitForCapture(h, tabId);
    await panel.bringToFront();
    await expect(panel.locator(".elhead .chip")).toBeVisible();
    await panel.waitForTimeout(800);
    await panel.screenshot({ path: join(dir, "sidepanel-inspect.png") });
    await panel.screenshot({ path: join(dir, "sidepanel-inspect-full.png"), fullPage: true });
    console.log("captured", cap.element.summary.label, cap.element.rect);
    // Page-wide Assets and Styles tabs.
    await panel.getByRole("tab", { name: /Assets/ }).click();
    await expect(panel.locator(".asset").first()).toBeVisible({ timeout: 30_000 });
    const assetCount = await panel.locator(".asset").count();
    expect(assetCount).toBeGreaterThan(40);
    expect(await panel.locator(".asset-section").count()).toBeGreaterThan(2);
    await panel.locator(".asset").nth(1).hover();
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(dir, "sidepanel-assets.png") });
    await panel.getByRole("tab", { name: "Styles" }).click();
    await expect(panel.locator(".color-grid li").first()).toBeVisible();
    expect(await panel.locator(".type-list li").count()).toBeGreaterThan(5);
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(dir, "sidepanel-styles.png") });
    await panel.screenshot({ path: join(dir, "sidepanel-styles-full.png"), fullPage: true });
    console.log("assets", assetCount);
    // Clone tab: centered card; the clone pops out to the floating panel and downloads the full page.
    await panel.getByRole("tab", { name: "Clone" }).click();
    await panel.waitForTimeout(300);
    await panel.screenshot({ path: join(dir, "sidepanel-clone.png") });
    const [download] = await Promise.all([anyDownload([page, panel]), panel.getByRole("button", { name: "Download Code" }).click()]);
    const { files, zip } = await unzipTo(readFileSync(await download.path()), join(OUT_DIR, "apple", "clone-tab"));
    expect(files.filter((f) => f.startsWith("assets/")).length).toBeGreaterThan(20);
    const meta = JSON.parse(await zip.file("element-capture/capture-metadata.json")!.async("string"));
    expect(meta.element.rect.width).toBe(await page.evaluate(() => document.body.getBoundingClientRect().width));
    const frame = await floatingFrame(page);
    await expect(frame.getByRole("status")).toContainText("Saved");
    await page.bringToFront();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(dir, "floating-panel.png") });
    console.log("clone files", files.length, "width", meta.element.rect.width);
  } finally {
    await h.close();
  }
});
