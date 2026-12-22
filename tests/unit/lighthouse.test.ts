import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixPrompt, isIssue, parseLighthouse, reportCsv, reportHtml, reportMarkdown, richText, type LighthouseReport } from "../../lib/shared/lighthouse";
import { addToHistory, earlierRuns, testableUrl, unreachableReason } from "../../lib/shared/pagespeed";

const lhr = JSON.parse(readFileSync("tests/fixtures/lhr.json", "utf8")) as Record<string, unknown>;

const sample = (over: Partial<LighthouseReport> = {}): LighthouseReport => ({
  source: "lighthouse",
  url: "https://x.test/a?token=1#b",
  at: "2026-01-02T00:00:00.000Z",
  strategy: "mobile",
  metrics: [],
  categories: [{ id: "seo", title: "SEO", score: 0.5, audits: [
    { id: "a", title: "Bad <b>thing</b>", description: "See [docs](https://d.test/x).", status: "fail", score: 0, items: [{ label: "=cmd()", selector: "div > a" }] },
    { id: "b", title: "Good", description: "", status: "pass", score: 1, items: [] },
  ] }],
  warnings: [],
  ...over,
});

describe("parseLighthouse", () => {
  it("reads a real Lighthouse 13 report", () => {
    const r = parseLighthouse(lhr);
    expect(r.version).toMatch(/^13\./);
    expect(Object.fromEntries(r.categories.map((c) => [c.id, c.score]))).toMatchObject({ performance: 1, accessibility: 0.95, seo: 0.82 });
    expect(r.metrics.map((m) => m.id)).toEqual(expect.arrayContaining(["first-contentful-paint", "largest-contentful-paint", "cumulative-layout-shift"]));
    expect(r.frames).toHaveLength(2);
    expect(r.screenshot).toMatch(/^data:image/);
    const a11y = r.categories.find((c) => c.id === "accessibility")!;
    const failing = a11y.audits.filter(isIssue);
    expect(failing.length).toBeGreaterThan(0);
    expect(failing.flatMap((a) => a.items).some((i) => i.selector)).toBe(true);
    expect(a11y.audits.some((a) => a.status === "manual")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("[object Object]");
  });

  it("reads a PageSpeed response with visitor data", () => {
    const r = parseLighthouse({ lighthouseResult: lhr, loadingExperience: { overall_category: "AVERAGE", metrics: { CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12, category: "AVERAGE", distributions: [{ proportion: 0.7 }, { proportion: 0.2 }, { proportion: 0.1 }] } } } });
    expect(r.field).toEqual({ scope: "page", rating: "average", metrics: [{ id: "cls", title: "Cumulative Layout Shift", display: "0.12", rating: "average", distribution: [0.7, 0.2, 0.1] }] });
  });

  it("rejects other JSON and drops unsafe images", () => {
    expect(() => parseLighthouse({ hello: 1 })).toThrow(/not a Lighthouse report/);
    expect(() => parseLighthouse(null)).toThrow();
    const r = parseLighthouse({ audits: { "final-screenshot": { details: { data: "https://evil.test/x.png" } } }, categories: { seo: { auditRefs: [{ id: "missing" }, null] } } });
    expect(r.screenshot).toBeUndefined();
    expect(r.categories[0]!.audits).toEqual([]);
  });
});

describe("report exports", () => {
  it("links only https addresses", () => {
    expect(richText("a [b](https://x.test/) `c` [d](javascript:alert(1))")).toEqual([
      { text: "a " }, { text: "b", url: "https://x.test/" }, { text: " " }, { text: "c", code: true }, { text: " [d](javascript:alert(1))" },
    ]);
  });
  it("escapes HTML and spreadsheet formulas", () => {
    expect(reportHtml(sample())).toContain("Bad &lt;b&gt;thing&lt;/b&gt;");
    expect(reportHtml(sample())).not.toContain("<b>thing");
    expect(reportCsv(sample())).toContain(`"'=cmd()"`);
  });
  it("puts issues, not passes, in Markdown and the fix prompt", () => {
    for (const text of [reportMarkdown(sample()), fixPrompt(sample())]) {
      expect(text).toContain("Bad <b>thing</b>");
      expect(text).toContain("div > a");
      expect(text).not.toContain("Good");
    }
  });
});

describe("addresses sent to Google", () => {
  it("removes credentials, fragment and, by default, the query", () => {
    expect(testableUrl("https://u:p@x.test/a?token=1#b")).toBe("https://x.test/a");
    expect(testableUrl("https://x.test/a?q=1#b", true)).toBe("https://x.test/a?q=1");
  });
  it("refuses local and private hosts", () => {
    for (const u of ["http://localhost:3000/", "http://127.0.0.1/", "http://10.1.2.3/", "http://192.168.1.1/", "http://172.20.0.1/", "http://[::1]/", "http://[fd00::1]/", "http://intranet/", "http://app.local/", "https://shop.test/", "file:///a.html", "chrome://settings"])
      expect(unreachableReason(u), u).toBeTruthy();
    for (const u of ["https://example.com/", "https://172.15.0.1/", "https://fdic.gov/", "https://10.example.com/"]) expect(unreachableReason(u), u).toBeNull();
  });
});

describe("history", () => {
  it("keeps 20 runs per page without the query, newest first", () => {
    let list = addToHistory([], sample());
    list = addToHistory(list, sample());
    expect(list).toEqual([{ url: "https://x.test/a", at: "2026-01-02T00:00:00.000Z", strategy: "mobile", scores: { seo: 50 } }]);
    for (let i = 1; i < 30; i++) list = addToHistory(list, sample({ at: `2026-02-${String(i).padStart(2, "0")}T00:00:00.000Z` }));
    expect(list).toHaveLength(20);
    expect(earlierRuns(list, sample({ at: "2026-02-29T00:00:00.000Z" }))[0]!.at).toBe("2026-02-28T00:00:00.000Z");
    expect(earlierRuns(list, sample({ strategy: "desktop" }))).toEqual([]);
  });
  it("ignores on-page audits, which have no scores", () => {
    expect(addToHistory([], sample({ categories: [{ id: "seo", title: "SEO", score: null, audits: [] }] }))).toEqual([]);
  });
});
