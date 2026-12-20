import { describe, expect, it } from "vitest";
import {
  absolutizeCssUrls,
  absolutizeSrcset,
  absolutizeUrl,
  assetFileName,
  extractCssUrls,
  isJavascriptUrl,
  parseSrcset,
  restrictedPageReason,
  safeFileName,
} from "../../lib/shared/sanitization";

describe("sanitization", () => {
  it("absolutizes relative URLs and leaves special schemes alone", () => {
    expect(absolutizeUrl("img/a.png", "https://x.test/dir/page")).toBe("https://x.test/dir/img/a.png");
    expect(absolutizeUrl("//cdn.test/a.png", "https://x.test/")).toBe("https://cdn.test/a.png");
    expect(absolutizeUrl("data:image/png;base64,AA", "https://x.test/")).toBe("data:image/png;base64,AA");
    expect(absolutizeUrl("#frag", "https://x.test/")).toBe("#frag");
  });

  it("detects javascript: URLs including obfuscated whitespace", () => {
    expect(isJavascriptUrl("javascript:alert(1)")).toBe(true);
    expect(isJavascriptUrl(" \tJaVaScRiPt:alert(1)")).toBe(true);
    expect(isJavascriptUrl("https://x.test")).toBe(false);
  });

  it("parses srcset candidates, with and without spaces after commas", () => {
    expect(parseSrcset("a.jpg 1x, b.jpg 2x")).toEqual([
      { url: "a.jpg", descriptor: "1x" },
      { url: "b.jpg", descriptor: "2x" },
    ]);
    expect(parseSrcset("a.jpg 100w,b.jpg 200w").map((c) => c.url)).toEqual(["a.jpg", "b.jpg"]);
    expect(parseSrcset("a.jpg,b.jpg").map((c) => c.url)).toEqual(["a.jpg,b.jpg"]); // spec: commas inside a URL
    expect(absolutizeSrcset("a.jpg 1x, /b.jpg 2x", "https://x.test/p/")).toBe("https://x.test/p/a.jpg 1x, https://x.test/b.jpg 2x");
  });

  it("extracts and absolutizes CSS url() references", () => {
    const css = `.a{background:url(img/a.png)} .b{background:url("data:image/png;base64,AA")} .c{mask:url('/m.svg')}`;
    expect(extractCssUrls(css)).toEqual(["img/a.png", "/m.svg"]);
    expect(absolutizeCssUrls(css, "https://x.test/css/main.css")).toContain('url("https://x.test/css/img/a.png")');
  });

  it("produces safe, collision-free file names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("etc-passwd");
    expect(safeFileName("")).toBe("file");
    const used = new Set<string>();
    expect(assetFileName("https://x.test/img/hero.jpg?x=1", "image/jpeg", used, 0)).toBe("hero.jpg");
    expect(assetFileName("https://x.test/other/hero.jpg", "image/jpeg", used, 1)).toBe("hero-2.jpg");
    expect(assetFileName("https://x.test/noext", "image/webp", used, 2)).toBe("noext.webp");
    expect(assetFileName("https://x.test/", undefined, used, 3)).toBe("asset-4.bin");
  });

  it("explains restricted pages", () => {
    expect(restrictedPageReason("chrome://settings")).toMatch(/internal/);
    expect(restrictedPageReason("https://chromewebstore.google.com/detail/x")).toMatch(/store/);
    expect(restrictedPageReason("https://www.apple.com/")).toBeNull();
  });
});
