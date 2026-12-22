import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessibilityAudits, accessibleName, bestPracticeAudits, layoutShiftScore, pageContext, robotsAllows, seoAudits, type SiteInfo } from "../../lib/content/audit";
import { findElement } from "../../lib/content/locate";
import type { AuditResult } from "../../lib/shared/lighthouse";

const win = window as Window & typeof globalThis;
const site: SiteInfo = { headers: new Headers(), status: 200, robots: "", sitemap: null };

function page(head: string, body: string, lang = "en") {
  document.documentElement.setAttribute("lang", lang);
  document.head.innerHTML = head;
  document.body.innerHTML = body;
  return pageContext(document, win);
}
const status = (list: AuditResult[]) => Object.fromEntries(list.map((a) => [a.id, a.status]));

// jsdom has no layout: treat every element as a visible 100×40 box.
beforeEach(() => {
  const rect = { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40, x: 0, y: 0 } as DOMRect;
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect);
});
afterEach(() => vi.restoreAllMocks());

describe("accessibility checks", () => {
  it("passes a well-built page", () => {
    const s = status(accessibilityAudits(page("", `<main><h1>Hi</h1><h2>Sub</h2><img src="a.png" alt=""><button>Go</button><label>Name <input></label><ul><li>x</li></ul></main>`)));
    expect(Object.values(s).filter((v) => v === "fail" || v === "warn")).toEqual([]);
    expect(s).toMatchObject({ "image-alt": "pass", label: "pass", "video-caption": "na", keyboard: "manual" });
  });
  it("finds common problems and names the element", () => {
    const list = accessibilityAudits(page(`<meta name="viewport" content="width=device-width, user-scalable=no">`, `
      <h1>Hi</h1><h4>Deep</h4><img id="pic" src="a.png"><button><svg></svg></button><a href="/x"></a><input>
      <div role="buton">x</div><div aria-hidden="true"><a href="/y">y</a><a id="skip" href="/z" tabindex="-1">z</a></div><p tabindex="3">t</p><li>loose</li>
      <span aria-labelledby="nope">z</span>`, ""));
    expect(status(list)).toMatchObject({
      "html-lang": "fail", "heading-order": "warn", "image-alt": "fail", "button-name": "fail", "link-name": "fail", label: "fail",
      "aria-roles": "fail", "aria-hidden-focus": "fail", tabindex: "warn", "list-structure": "fail", "aria-refs": "warn", "main-landmark": "warn", "meta-viewport": "fail",
    });
    expect(list.find((a) => a.id === "image-alt")!.items[0]!.selector).toBe("#pic");
    expect(list.find((a) => a.id === "aria-hidden-focus")!.items).toHaveLength(1); // tabindex="-1" is fine
  });
  it("measures contrast, and skips text over images", () => {
    const list = accessibilityAudits(page("", `
      <p id="low" style="color:rgb(170,170,170);background-color:rgb(255,255,255)">low</p>
      <p style="color:rgb(0,0,0);background-color:rgb(255,255,255)">fine</p>
      <div style="background-image:url(a.png)"><p style="color:rgb(170,170,170)">over image</p></div>`));
    const c = list.find((a) => a.id === "contrast")!;
    expect(c.items.map((i) => i.selector)).toEqual(["#low"]);
    expect(c.items[0]!.detail).toContain("2.32:1");
    expect(c.description).toContain("1 text element ");
  });
  it("reads accessible names", () => {
    page("", `<b id="l">Label</b><button aria-labelledby="l"></button><a href="#"><img src="x" alt="Home"></a><button><span aria-hidden="true">×</span></button>`);
    expect([...document.querySelectorAll("button, a")].map((e) => accessibleName(e, win))).toEqual(["Label", "Home", ""]);
  });
});

describe("SEO and best-practice checks", () => {
  it("finds problems", () => {
    const ctx = page(`<title>Hi</title><meta name="robots" content="noindex"><link rel="canonical" href="/x"><script type="application/ld+json">{bad</script>`, `<a href="javascript:void(0)">Menu</a><a href="/p">Learn more</a><font>old</font>`);
    expect(status(seoAudits(ctx, site))).toMatchObject({ indexable: "fail", title: "warn", description: "fail", h1: "warn", viewport: "fail", canonical: "fail", "crawlable-links": "warn", "link-text": "warn", "structured-data": "fail", sitemap: "info" });
    expect(status(bestPracticeAudits(ctx, site))).toMatchObject({ "deprecated-html": "warn", "security-headers": "warn" });
  });
  it("lists structured data types, and skips what it could not read", () => {
    const ctx = page(`<script type="application/ld+json">{"@graph":[{"@type":"Product"},{"@type":["Offer"]}]}</script>`, "");
    const list = seoAudits(ctx, { headers: null, status: null, robots: null, sitemap: null });
    expect(list.find((a) => a.id === "structured-data")).toMatchObject({ status: "pass", display: "Product, Offer" });
    expect(status(list)).toMatchObject({ "robots-txt": "na", sitemap: "na" });
    expect(status(bestPracticeAudits(ctx, { headers: null, status: null, robots: null, sitemap: null }))["security-headers"]).toBe("na");
  });
  it("applies robots.txt rules", () => {
    const txt = "User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\n\nUser-agent: other\nDisallow: /";
    expect(["/", "/private/x", "/private/ok/1", "/a.pdf", "/a.pdfx"].map((p) => robotsAllows(txt, p))).toEqual([true, false, true, false, true]);
    expect(robotsAllows("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow:", "/")).toBe(false);
  });
});

it("layoutShiftScore uses the worst burst and ignores shifts after input", () => {
  const s = (startTime: number, value: number, hadRecentInput = false) => ({ startTime, value, hadRecentInput });
  expect(layoutShiftScore([s(0, 0.1), s(500, 0.1), s(3000, 0.05), s(3100, 9, true)])).toBeCloseTo(0.2);
  expect(layoutShiftScore([])).toBe(0);
});

it("findElement tolerates bad selectors and skips extension UI", () => {
  page("", `<p class="a"></p><div data-wec-owned><i></i></div>`);
  expect(findElement(document, ".a")?.tagName).toBe("P");
  expect(findElement(document, "p[")).toBeNull();
  expect(findElement(document, "i")).toBeNull();
});
