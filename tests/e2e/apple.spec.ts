// Real-site test: capture and export apple.com sections (and the whole page)
// with their assets, then render each exported clone next to the original.
// Output (git-ignored) is written to test-output/apple/<target>/.
// Apple content is copyrighted: these exports are local test artifacts only.
import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  OUT_DIR,
  captureIs,
  downloadZip,
  launch,
  openSidePanel,
  overlayPresent,
  pickAt,
  startInspecting,
  tabIdFor,
  unzipTo,
  waitForCapture,
  type Harness,
} from "./harness";
import type { ElementCapture } from "../../lib/shared/types";

const URL = "https://www.apple.com/";
const TARGETS: { name: string; selector: string }[] = [
  { name: "globalnav", selector: "#globalnav" },
  { name: "hero", selector: "main section.section-hero" },
  { name: "promo", selector: "main section.section-promo" },
  { name: "entertainment-gallery", selector: "main section.section-endless-entertainment-gallery" },
  { name: "footer", selector: "#ac-globalfooter" },
  { name: "full-page", selector: "body" },
];

let h: Harness;
test.beforeAll(async () => {
  h = await launch();
});
test.afterAll(async () => h?.close());

/** Scroll through the page so lazy-loaded images and sections resolve. */
async function warmUp(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(1000);
}

async function pickTarget(page: Page, panel: Page, tabId: number, selector: string, prev?: string): Promise<ElementCapture> {
  await panel.bringToFront();
  await panel.getByRole("button", { name: /Pick element|Start Inspecting/ }).first().click();
  await expect.poll(() => overlayPresent(page)).toBe(true);
  // Park the mouse away from the global nav: its hover flyout covers the page.
  await page.bringToFront();
  await page.mouse.move(720, 880);
  await page.waitForTimeout(800);
  // Point at the target's top-left area (inside the viewport) and pick.
  const point = await page.evaluate((sel) => {
    const target = document.querySelector(sel)!;
    const el = sel === "body" ? document.querySelector("main")! : target;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    // Hide the inspector overlay while probing so hit-testing sees the page.
    const host = document.querySelector("wec-inspector-root") as HTMLElement | null;
    host?.style.setProperty("display", "none");
    const restore = () => host?.style.removeProperty("display");
    // Find a visible point whose hit-test lands inside the target (not under the sticky nav).
    for (let fy = 0.5; fy <= 0.95; fy += 0.05)
      for (let fx = 0.05; fx <= 0.95; fx += 0.1) {
        const x = r.left + r.width * fx;
        const y = Math.max(r.top, 0) + (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * (fy <= 0.5 ? fy : fy - 0.5);
        const hit = document.elementFromPoint(x, y);
        if (hit && target.contains(hit) && hit !== document.body) {
          restore();
          return { x, y };
        }
      }
    restore();
    return { x: r.left + 20, y: Math.max(r.top, 0) + 20 };
  }, selector);
  await page.waitForTimeout(300);
  await pickAt(page, point.x, point.y);
  let cap = await waitForCapture(h, tabId, prev);
  console.log(`[${selector}] picked ${cap.element.selector}`);
  // Walk up with "Inspect parent" until the selection is the target.
  for (let i = 0; i < 25 && !(await captureIs(page, cap, selector)) && cap.element.tagName !== "body"; i++) {
    await panel.bringToFront();
    await panel.getByRole("button", { name: "Inspect parent" }).click();
    const status = await panel.getByRole("status").textContent().catch(() => "");
    cap = await waitForCapture(h, tabId, cap.id).catch((e) => {
      throw new Error(`${e.message} after parent of ${cap.element.selector}; panel status: ${status}`);
    });
    console.log(`  -> parent ${cap.element.selector} (${cap.element.nodeCount} nodes)`);
  }
  expect(await captureIs(page, cap, selector)).toBe(true);
  return cap;
}

test("clone apple.com sections and full page with assets", async () => {
  const page = await h.context.newPage();
  await page.goto(URL, { waitUntil: "load" });
  await warmUp(page);
  const tabId = await tabIdFor(h, page);
  const panel = await openSidePanel(h, tabId);
  await startInspecting(panel, page);

  const summary: Record<string, unknown>[] = [];
  let prev: string | undefined;
  for (const target of TARGETS) {
    const started = Date.now();
    const cap = await pickTarget(page, panel, tabId, target.selector, prev);
    prev = cap.id;
    const captureMs = Date.now() - started;

    // Invariants on every capture.
    expect(cap.element.html).not.toMatch(/<script[\s>]/i);
    expect(cap.element.html).not.toMatch(/\son[a-z]+=/i);
    expect(cap.styles.computedCss).toContain(`.${cap.rootClass}`);

    const exportStart = Date.now();
    const dir = join(OUT_DIR, "apple", target.name);
    const { files, zip } = await unzipTo(await downloadZip(panel), dir);
    const exportMs = Date.now() - exportStart;
    expect(files).toEqual(expect.arrayContaining(["index.html", "styles.css", "README.md", "capture-metadata.json"]));
    const meta = JSON.parse(await zip.file("element-capture/capture-metadata.json")!.async("string"));
    const downloaded = meta.assets.filter((a: { downloaded: boolean }) => a.downloaded);
    const failed = meta.assets.filter((a: { selected: boolean; downloaded: boolean; url: string }) => a.selected && !a.downloaded && !a.url.startsWith("inline:"));

    // Screenshot original (inspector stopped so no overlay) and the clone.
    await panel.getByRole("button", { name: "Stop", exact: true }).click();
    await expect.poll(() => overlayPresent(page)).toBe(false);
    await page.bringToFront();
    const orig = page.locator(target.selector).first();
    await orig.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await orig.screenshot({ path: join(dir, "_original.png"), animations: "disabled" }).catch(() => {});
    const clone = await h.context.newPage();
    await clone.goto(`file://${join(dir, "index.html")}`);
    await clone.waitForTimeout(1500);
    await clone.locator(`.${cap.rootClass}`).first().screenshot({ path: join(dir, "_clone.png"), animations: "disabled" }).catch(() => {});
    const cloneBox = await clone.locator(`.${cap.rootClass}`).first().boundingBox();
    await clone.close();
    // Restart inspecting for the next target.
    await panel.bringToFront();
    await startInspecting(panel, page);

    summary.push({
      target: target.name,
      selector: cap.element.selector,
      nodes: cap.element.nodeCount,
      htmlKB: Math.round(cap.element.html.length / 1024),
      sourceRules: cap.styles.sourceRules.length,
      keyframes: cap.keyframesCss.length,
      animations: cap.animations.length,
      fontFaces: cap.styles.fontFaces.length,
      inaccessibleStylesheets: cap.styles.inaccessibleStylesheets.length,
      assetsFound: cap.assets.length,
      assetsDownloaded: downloaded.length,
      assetsFailed: failed.length,
      files: files.length,
      hasComponentJs: files.includes("component.js"),
      originalSize: `${cap.element.rect.width}x${cap.element.rect.height}`,
      cloneSize: cloneBox ? `${Math.round(cloneBox.width)}x${Math.round(cloneBox.height)}` : "n/a",
      captureMs,
      exportMs,
    });
    expect(downloaded.length).toBeGreaterThan(target.name === "footer" ? -1 : 0);
  }
  writeFileSync(join(OUT_DIR, "apple", "summary.json"), JSON.stringify(summary, null, 2));
  console.table(summary);
});
