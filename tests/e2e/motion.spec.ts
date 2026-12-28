// Script-driven animation in page clones: recorded on a local fixture, then
// replayed from disk and compared with the live page.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT_DIR, anyDownload, launch, openSidePanel, startServers, tabIdFor, unzipTo, type Harness, type Servers } from "./harness";

let h: Harness;
let s: Servers;
const dir = join(OUT_DIR, "fixture", "motion");
const file = `file://${join(dir, "index.html")}`;

test.beforeAll(async () => {
  [h, s] = await Promise.all([launch(), startServers()]);
});
test.afterAll(async () => {
  await h?.close();
  await s?.close();
});

/** What a reader sees at a scroll position. */
const look = async (page: Page, y: number) => {
  await page.evaluate((to) => scrollTo(0, to), y);
  await page.waitForTimeout(700);
  return page.evaluate(() => {
    const q = (sel: string) => document.querySelector(sel)!;
    const pixel = (q("canvas") as HTMLCanvasElement).getContext("2d")!;
    let red = -1;
    try {
      red = pixel.getImageData(10, 10, 1, 1).data[0]!;
    } catch {
      // Frames loaded from file:// taint the canvas.
    }
    return {
      pinTop: Math.round(q(".pin").getBoundingClientRect().top),
      bar: Math.round(q(".bar").getBoundingClientRect().left),
      reveal: getComputedStyle(q(".reveal")).opacity,
      panel: getComputedStyle(q(".panel")).backgroundColor,
      red,
    };
  });
};

test("a clone replays intro, pin, scrub, reveal, class, timer and canvas animation", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/motion.html`);
  const panel = await openSidePanel(h, await tabIdFor(h, page));
  await panel.getByRole("tab", { name: "Clone" }).click();
  const [download] = await Promise.all([anyDownload([page, panel], 120_000), panel.getByRole("button", { name: "Download Code" }).click()]);
  await page.bringToFront();
  const { files, zip } = await unzipTo(readFileSync(await download.path()), dir);
  expect(files).toEqual(expect.arrayContaining(["animation/motion.js", "animation/viewport.js", "animation/frames/canvas-1-001.webp"]));
  const text = (name: string) => zip.file(`element-capture/${name}`)!.async("string");
  // The page's own script never leaves the page.
  for (const name of ["index.html", "animation/motion.js"]) expect(await text(name)).not.toMatch(/revealed = true|classList\.toggle/);
  // Form text is left out, and recorded images point at the site or a downloaded file.
  for (const name of ["index.html", "animation/motion.js"]) expect(await text(name)).not.toContain("typed-secret");
  expect(await text("animation/motion.js")).toMatch(/"s:background-image".*url\(\\"(http|assets\/)/);
  // The recording leaves nothing behind on the user's page.
  expect(await page.evaluate(() => [scrollY, document.querySelectorAll("iframe").length])).toEqual([0, 0]);

  const clone = await h.context.newPage();
  const errors: string[] = [];
  clone.on("pageerror", (e) => errors.push(e.message));
  await clone.goto(file);
  // Opening animation: starts hidden, ends in place.
  const title = () => clone.evaluate(() => Number(getComputedStyle(document.querySelector(".title")!).opacity));
  expect(await title()).toBeLessThan(0.9);
  await expect.poll(title).toBe(1);
  // The slide on screen is the one the page marked active, so its text shows.
  expect(await clone.evaluate(() => [Math.round(document.querySelector(".track .active")!.getBoundingClientRect().left), getComputedStyle(document.querySelector(".track .active p")!).visibility])).toEqual([0, "visible"]);

  const live = await h.context.newPage();
  await live.goto(`${s.origin}/motion.html`);
  await live.waitForTimeout(1200);
  for (const y of [0, 300, 700, 1000, 1450, 1790, 2100, 2600]) {
    await live.bringToFront();
    const want = await look(live, y);
    await clone.bringToFront();
    const got = await look(clone, y);
    expect(Math.abs(got.pinTop - want.pinTop), `pin at ${y}`).toBeLessThanOrEqual(2);
    expect(Math.abs(got.bar - want.bar), `bar at ${y}`).toBeLessThanOrEqual(8);
    expect([got.reveal, got.panel], `reveal and panel at ${y}`).toEqual([want.reveal, want.panel]);
  }
  // Scrolling back: the class change reverts, the one-time reveal stays.
  expect(await look(clone, 1000)).toMatchObject({ reveal: "1", panel: "rgb(255, 255, 255)" });
  // The timer runs on, without scrolling.
  await look(clone, 2000);
  const slide = () => clone.evaluate(() => document.querySelector(".slide")!.getBoundingClientRect().left);
  const seen = new Set<number>();
  for (let i = 0; i < 6; i++) {
    seen.add(Math.round(await slide()));
    await clone.waitForTimeout(400);
  }
  expect(seen.size).toBeGreaterThan(3);
  expect(errors).toEqual([]);

  // Another window size: shown at the recorded size, scaled to fit.
  await clone.setViewportSize({ width: 720, height: 600 });
  await expect.poll(() => clone.url()).toContain("scaled.html");
  await clone.waitForLoadState();
  await expect.poll(() => clone.frames().length).toBe(2);
  const frame = clone.frames()[1]!;
  await frame.waitForLoadState();
  expect(await frame.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
  const box = await clone.locator("iframe").boundingBox();
  expect(Math.round(box!.width)).toBe(720);
  for (const p of [clone, live, panel, page]) await p.close();
});

test("a page that refuses framing is still cloned", async () => {
  const page = await h.context.newPage();
  await page.route("**/motion.html", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "x-frame-options": "DENY" } });
  });
  await page.goto(`${s.origin}/motion.html`);
  const panel = await openSidePanel(h, await tabIdFor(h, page));
  await panel.getByRole("tab", { name: "Clone" }).click();
  const [download] = await Promise.all([anyDownload([page, panel], 60_000), panel.getByRole("button", { name: "Download Code" }).click()]);
  const { files } = await unzipTo(readFileSync(await download.path()), join(OUT_DIR, "fixture", "motion-unframed"));
  expect(files).toContain("index.html");
  expect(files).not.toContain("animation/motion.js");
  for (const p of [panel, page]) await p.close();
});
