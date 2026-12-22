// Shared E2E harness: launches Chromium with the unpacked (test) extension and
// drives the real side-panel / floating-panel / content-script flow.
import { chromium, expect, type BrowserContext, type Download, type Frame, type Page, type Worker } from "@playwright/test";
import JSZip from "jszip";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { ElementCapture } from "../../lib/shared/types";

export const ROOT = resolve(import.meta.dirname, "../..");
export const EXT_DIR = resolve(ROOT, ".output/chrome-mv3-e2e");
export const OUT_DIR = resolve(ROOT, "test-output");

export interface Harness {
  context: BrowserContext;
  sw: Worker;
  extensionId: string;
  close(): Promise<void>;
}

export async function launch(): Promise<Harness> {
  const userDataDir = mkdtempSync(join(tmpdir(), "wec-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  const extensionId = new URL(sw.url()).host;
  return {
    context,
    sw,
    extensionId,
    async close() {
      await context.close();
      rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

export async function tabIdFor(h: Harness, page: Page): Promise<number> {
  const url = page.url();
  const id = await h.sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === u)?.id ?? tabs.find((t) => t.url?.startsWith(u.split("#")[0]!))?.id;
  }, url);
  if (id === undefined) throw new Error(`No tab found for ${url}`);
  return id;
}

export async function setSettings(h: Harness, patch: Record<string, unknown>): Promise<void> {
  await h.sw.evaluate(async (p) => {
    const cur = ((await chrome.storage.local.get("settings")).settings ?? {}) as Record<string, unknown>;
    await chrome.storage.local.set({ settings: { ...cur, ...p } });
  }, patch);
}

export async function openSidePanel(h: Harness, tabId: number): Promise<Page> {
  const panel = await h.context.newPage();
  await panel.setViewportSize({ width: 420, height: 900 });
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html?tabId=${tabId}`);
  return panel;
}

/** Floating in-page panel host present (closed shadow root, so only its host is visible). */
export async function floatingPresent(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.querySelector("wec-floating-root"));
}

/** The floating panel's frame (the extension's own panel page inside the inspected tab). */
export async function floatingFrame(page: Page): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().includes("/sidepanel.html") && f.url().includes("mode=floating")), { timeout: 15_000 }).toBe(true);
  const frame = page.frames().find((f) => f.url().includes("/sidepanel.html") && f.url().includes("mode=floating"))!;
  await frame.waitForLoadState("domcontentloaded");
  return frame;
}

/** Wait for a download started by any of the given pages (side panel tab or the page hosting the floating panel). */
export async function anyDownload(pages: Page[], timeout = 240_000): Promise<Download> {
  return Promise.race(pages.map((p) => p.waitForEvent("download", { timeout })));
}

export async function getCapture(h: Harness, tabId: number): Promise<ElementCapture | null> {
  // Read from the extension's IndexedDB store (same origin as the service worker).
  return h.sw.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("web-element-capture", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("captures");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction("captures").objectStore("captures").get(id);
          get.onsuccess = () => {
            db.close();
            resolve((get.result ?? null) as never);
          };
          get.onerror = () => reject(get.error);
        };
      }),
    tabId,
  ) as Promise<ElementCapture | null>;
}

export async function waitForCapture(h: Harness, tabId: number, notId?: string, timeout = 60_000): Promise<ElementCapture> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const c = await getCapture(h, tabId);
    if (c && c.id !== notId) return c;
    await new Promise((r) => setTimeout(r, 200));
  }
  const state = await h.sw.evaluate(async (id) => (await chrome.storage.session.get(`state:${id}`))[`state:${id}`], tabId);
  throw new Error(`Timed out waiting for capture. State: ${JSON.stringify(state)}`);
}

/** Overlay host present in the page (closed shadow root, so only its host is visible). */
export async function overlayPresent(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.querySelector("wec-inspector-root"));
}

/** Start inspecting through the side panel button. */
export async function startInspecting(panel: Page, page: Page): Promise<void> {
  await panel.getByRole("button", { name: "Start Inspecting" }).first().click();
  await expect.poll(() => overlayPresent(page), { timeout: 15_000 }).toBe(true);
}

/** Hover then click at the centre of an element's first visible point. */
export async function pickAt(page: Page, x: number, y: number): Promise<void> {
  await page.bringToFront();
  await page.mouse.move(x - 5, y - 5);
  await page.mouse.move(x, y, { steps: 3 });
  await page.waitForTimeout(150);
  await page.mouse.click(x, y);
}

export async function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`No box for ${selector}`);
  return { x: box.x + Math.min(box.width / 2, 40), y: box.y + Math.min(box.height / 2, 20) };
}

/** Does the captured selector resolve to the same node as `target`? */
export async function captureIs(page: Page, capture: ElementCapture, target: string): Promise<boolean> {
  return page.evaluate(([s, t]) => document.querySelector(s) === document.querySelector(t), [capture.element.selector, target] as const);
}

/** Click "Download ZIP" in the side panel and return the ZIP bytes. */
export async function downloadZip(panel: Page): Promise<Buffer> {
  await panel.bringToFront();
  const [download] = await Promise.all([
    panel.waitForEvent("download", { timeout: 240_000 }),
    panel.locator("header").getByRole("button", { name: "Download ZIP" }).click(),
  ]);
  const path = await download.path();
  return readFileSync(path);
}

export async function unzipTo(buf: Buffer, dir: string): Promise<{ zip: JSZip; files: string[] }> {
  const zip = await JSZip.loadAsync(buf);
  rmSync(dir, { recursive: true, force: true });
  const files: string[] = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const rel = name.replace(/^element-capture\//, "");
    files.push(rel);
    const target = join(dir, rel);
    if (!target.startsWith(dir)) throw new Error(`Unsafe path in zip: ${name}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, await entry.async("nodebuffer"));
  }
  return { zip, files: files.sort() };
}

// ---------------------------------------------------------------------------
// Local fixture servers (page origin + a second, cross-origin server)
// ---------------------------------------------------------------------------

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVQI12P8z8DwnwEIGBkZGBgYGAAx1wP/7Y5yZQAAAABJRU5ErkJggg==",
  "base64",
);

export interface Servers {
  origin: string;
  remote: string;
  close(): Promise<void>;
}

function listen(server: Server): Promise<number> {
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
}

export async function startServers(): Promise<Servers> {
  const fixtures = resolve(ROOT, "tests/fixtures");
  let remoteOrigin = "";
  const remote = createServer((req, res) => {
    // No CORS headers: the page can display these but cannot read their bytes.
    if (req.url?.endsWith(".png")) {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(PNG_1X1);
    } else if (req.url === "/cors-fonts.css") {
      // Like Google Fonts: linked without `crossorigin`, but readable with CORS.
      res.writeHead(200, { "content-type": "text/css", "access-control-allow-origin": "*" });
      res.end(`@font-face { font-family: Hosted; src: url(${remoteOrigin}/latin.woff2) format("woff2"); unicode-range: U+0000-00FF; }
@font-face { font-family: Hosted; src: url(${remoteOrigin}/cyrillic.woff2) format("woff2"); unicode-range: U+0400-045F; }`);
    } else if (req.url?.endsWith(".css")) {
      res.writeHead(200, { "content-type": "text/css" });
      res.end(".box { padding: 20px; background: rgb(240, 240, 255); border: 1px solid rgb(0, 0, 200); }");
    } else {
      res.writeHead(404).end();
    }
  });
  const remotePort = await listen(remote);
  remoteOrigin = `http://127.0.0.1:${remotePort}`;

  const main = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const types: Record<string, string> = { html: "text/html", css: "text/css", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2" };
    if (path === "/img/pixel.png") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG_1X1);
    }
    if (path === "/fonts/demo.woff2") {
      res.writeHead(200, { "content-type": "font/woff2" });
      return res.end(Buffer.from("wOF2-not-a-real-font"));
    }
    const file = join(fixtures, path === "/" ? "sample.html" : path);
    if (!file.startsWith(fixtures)) return res.writeHead(403).end();
    try {
      let body: Buffer | string = readFileSync(file);
      const ext = file.split(".").pop() ?? "";
      if (ext === "html") body = body.toString("utf8").replaceAll("{{REMOTE}}", remoteOrigin);
      res.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/html" }).end("<h1>404</h1>");
    }
  });
  const mainPort = await listen(main);
  return {
    origin: `http://127.0.0.1:${mainPort}`,
    remote: remoteOrigin,
    close: async () => {
      await new Promise((r) => main.close(r));
      await new Promise((r) => remote.close(r));
    },
  };
}
