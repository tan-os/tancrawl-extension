// Lighthouse tab: on-page audit, official run (Google's API is mocked), import and exports.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT_DIR, ROOT, floatingFrame, launch, openSidePanel, overlayPresent, startServers, tabIdFor, type Harness, type Servers } from "./harness";

let h: Harness;
let s: Servers;
const LHR = join(ROOT, "tests/fixtures/lhr.json");
const clipboard = (p: Page) => p.evaluate(() => navigator.clipboard.readText());

test.beforeAll(async () => {
  s = await startServers();
  h = await launch();
  await h.context.grantPermissions(["clipboard-read", "clipboard-write"]);
});
test.afterAll(async () => {
  await h?.close();
  await s?.close();
});

test("audits the page, shows elements on it and exports", async () => {
  const page = await h.context.newPage();
  await page.goto(`${s.origin}/sample.html`);
  const panel = await openSidePanel(h, await tabIdFor(h, page));
  await panel.getByRole("tab", { name: "Lighthouse" }).click();
  await panel.getByRole("button", { name: "Audit this page" }).click();
  await expect(panel.getByText(/On-page audit ·/)).toBeVisible({ timeout: 20_000 });
  await expect(panel.locator(".lh-tallies li")).toHaveCount(4);
  await expect(panel.locator(".lh-metrics").getByText("Largest Contentful Paint")).toBeVisible();
  await panel.screenshot({ path: join(OUT_DIR, "lighthouse-page.png"), fullPage: true });

  // Known problems of the fixture are reported.
  for (const t of ["Page description needs work", "Link text isn't descriptive", "Page isn't set up for phones"]) await expect(panel.locator(".lh-audit", { hasText: t })).toBeVisible();

  // Show on page: a temporary outline, without starting the inspector.
  await panel.locator(".lh-audit", { hasText: "Link text isn't descriptive" }).locator("summary").click();
  await panel.getByRole("button", { name: /^Show on page: .*Learn more/ }).click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector("html > div[data-wec-owned]"))).toBe(true);
  expect(await overlayPresent(page)).toBe(false);
  await expect.poll(() => page.evaluate(() => !!document.querySelector("html > div[data-wec-owned]")), { timeout: 10_000 }).toBe(false);

  await panel.getByRole("button", { name: "Copy AI fix prompt" }).click();
  await expect(panel.getByRole("status")).toContainText("Copied fix prompt");
  await panel.bringToFront();
  expect(await clipboard(panel)).toContain("Link text isn't descriptive");

  for (const [label, ext] of [["Web page", "html"], ["Data", "json"], ["Markdown .md", "md"], ["Spreadsheet", "csv"]] as const) {
    await panel.locator(".menu-btn").click();
    const [d] = await Promise.all([panel.waitForEvent("download"), panel.locator(".menu-list button", { hasText: label }).click()]);
    expect(d.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    expect(readFileSync(await d.path(), "utf8")).toContain(s.origin);
  }

  // Inspect opens the element in the Inspect tab.
  await panel.getByRole("button", { name: /^Inspect: .*Learn more/ }).click();
  await expect(panel.locator(".elhead .chip")).toContainText("a", { timeout: 15_000 });

  // The report is still there, and goes away when the page navigates.
  await panel.getByRole("tab", { name: "Lighthouse" }).click();
  await expect(panel.locator(".lh-tallies")).toBeVisible();
  await page.reload();
  await expect(panel.locator(".lh-tallies")).toHaveCount(0);

  // Local pages can't be sent to Google; a saved report can be imported instead.
  await panel.getByRole("button", { name: "Official Lighthouse" }).click();
  await expect(panel.getByText("Google can't reach local or private addresses")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Run Lighthouse" })).toHaveCount(0);
  await panel.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(panel.getByRole("status")).toContainText("not a Lighthouse report");
  await panel.locator('input[type="file"]').setInputFiles(LHR);
  await expect(panel.locator(".lh-gauge")).toHaveCount(5);
  await panel.locator(".lh-gauge").first().scrollIntoViewIfNeeded();
  await panel.screenshot({ path: join(OUT_DIR, "lighthouse-import.png"), fullPage: true });
  await page.close();
  await panel.close();
});

test("runs official Lighthouse with the user's key and keeps history", async () => {
  const site = "https://shop.example.com/item";
  const html = readFileSync(join(ROOT, "tests/fixtures/sample.html"), "utf8").replaceAll("{{REMOTE}}", s.remote);
  await h.context.route("https://shop.example.com/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
  const sent: { url: URL; key: string | undefined }[] = [];
  let reply: { status: number; json: unknown } = { status: 400, json: { error: { message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } } };
  await h.context.route("https://www.googleapis.com/pagespeedonline/**", (r) => {
    sent.push({ url: new URL(r.request().url()), key: r.request().headers()["x-goog-api-key"] });
    return r.fulfill(reply);
  });

  const page = await h.context.newPage();
  await page.goto(`${site}?session=secret#part`);
  const panel = await openSidePanel(h, await tabIdFor(h, page));
  await panel.getByRole("tab", { name: "Lighthouse" }).click();
  await panel.getByRole("button", { name: "Official Lighthouse" }).click();
  await expect(panel.locator(".lh-url")).toHaveText(site);
  const run = panel.getByRole("button", { name: "Run Lighthouse" });
  await expect(run).toBeDisabled();
  await panel.screenshot({ path: join(OUT_DIR, "lighthouse-setup.png"), fullPage: true });
  await panel.getByLabel("Google API key").fill("test-key");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  expect(sent).toHaveLength(0); // nothing is sent before the user runs it

  await run.click();
  await expect(panel.getByRole("status")).toContainText("didn't accept this API key");

  const lhr = JSON.parse(readFileSync(LHR, "utf8")) as { finalDisplayedUrl: string; fetchTime: string; categories: { seo: { score: number } } };
  lhr.finalDisplayedUrl = site;
  const field = { percentile: 2300, category: "FAST", distributions: [{ proportion: 0.8 }, { proportion: 0.15 }, { proportion: 0.05 }] };
  reply = { status: 200, json: { lighthouseResult: lhr, loadingExperience: { overall_category: "FAST", metrics: { LARGEST_CONTENTFUL_PAINT_MS: field } } } };
  await run.click();
  await expect(panel.locator(".lh-gauge")).toHaveCount(5);
  await expect(panel.getByText("Real visitors: this page")).toBeVisible();

  const last = sent.at(-1)!;
  expect(last.key).toBe("test-key");
  expect(last.url.searchParams.get("url")).toBe(site);
  expect(last.url.searchParams.getAll("category")).toEqual(["performance", "accessibility", "best-practices", "seo"]);
  expect(last.url.href).not.toMatch(/secret|test-key/);

  // A second run shows the change and the history.
  lhr.categories.seo.score = 0.92;
  lhr.fetchTime = new Date().toISOString();
  await run.click();
  await expect(panel.locator(".lh-gauge", { hasText: "SEO" }).locator("small")).toHaveText("+10");
  await expect(panel.getByRole("button", { name: "History (2)" })).toBeVisible();
  await panel.screenshot({ path: join(OUT_DIR, "lighthouse-official.png"), fullPage: true });

  // Five tabs fit in the floating panel.
  await panel.getByRole("button", { name: "Pop out to floating window" }).click();
  const frame = await floatingFrame(page);
  await frame.getByRole("tab", { name: "Lighthouse" }).click();
  await page.bringToFront();
  await page.screenshot({ path: join(OUT_DIR, "lighthouse-floating.png") });
  expect(await frame.locator(".tabs").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});
