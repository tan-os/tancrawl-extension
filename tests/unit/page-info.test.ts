import { describe, expect, it } from "vitest";
import { assetTypeFromUrl, collectPageInfo, fileNameFromUrl, fontKey, parseFontFace, toHex } from "../../lib/content/page-info";

describe("toHex", () => {
  it("normalizes rgb/rgba/hex and drops transparent", () => {
    expect(toHex("rgb(255, 0, 16)")).toBe("#ff0010");
    expect(toHex("rgba(0, 0, 0, 0.5)")).toBe("#00000080");
    expect(toHex("rgb(0 128 255 / 50%)")).toBe("#0080ff80");
    expect(toHex("#abc")).toBe("#aabbcc");
    expect(toHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(toHex("transparent")).toBeNull();
  });
});

describe("asset helpers", () => {
  it("types assets by extension", () => {
    expect(assetTypeFromUrl("https://x.test/a.woff2?v=1", "image")).toBe("font");
    expect(assetTypeFromUrl("https://x.test/logo.svg", "image")).toBe("svg");
    expect(assetTypeFromUrl("https://x.test/fav.png", "icon")).toBe("icon");
    expect(assetTypeFromUrl("https://x.test/clip.mp4", "other")).toBe("video");
    expect(assetTypeFromUrl("https://x.test/img", "image")).toBe("image");
  });
  it("derives file names", () => {
    expect(fileNameFromUrl("https://x.test/a/hero%20large.jpg?x=1", "image")).toBe("hero large.jpg");
    expect(fileNameFromUrl("https://x.test/", "icon")).toBe("x.test-icon");
  });
});

describe("collectPageInfo", () => {
  it("finds page-wide assets and metadata (never extension-owned nodes)", () => {
    document.head.innerHTML = `
      <title>Fixture</title>
      <meta name="description" content="A page">
      <meta property="og:title" content="OG title">
      <meta property="og:image" content="https://cdn.test/og.png">
      <link rel="icon" href="/favicon.png">
      <link rel="preload" as="font" href="/fonts/x.woff2" crossorigin>
      <style>@media (min-width: 2000px) { .hero { background-image: url("/img/hero-wide.jpg"); } }</style>`;
    document.body.innerHTML = `
      <img src="/img/a.png" srcset="/img/a-2x.png 2x">
      <video poster="/img/poster.jpg"><source src="/media/clip.mp4"></video>
      <div style="background-image: url('/img/bg.jpg')"></div>
      <div data-wec-owned><img src="/img/extension-owned.png"></div>`;
    const info = collectPageInfo(document);
    const urls = info.assets.map((a) => new URL(a.url).pathname);
    expect(urls).toEqual(
      expect.arrayContaining(["/img/a.png", "/img/a-2x.png", "/img/poster.jpg", "/media/clip.mp4", "/img/bg.jpg", "/favicon.png", "/og.png", "/fonts/x.woff2", "/img/hero-wide.jpg"]),
    );
    expect(urls).not.toContain("/img/extension-owned.png");
    expect(info.assets.find((a) => a.url.endsWith("/fonts/x.woff2"))?.type).toBe("font");
    expect(info.assets.find((a) => a.url.endsWith("/favicon.png"))?.type).toBe("icon");
    expect(info.meta.title).toBe("Fixture");
    expect(info.meta.description).toBe("A page");
    expect(info.meta.social["og:title"]).toBe("OG title");
    expect(info.meta.counts.images).toBe(2);
  });
});

describe("parseFontFace", () => {
  it("reads family, weight, style and the preferred source", () => {
    const face = parseFontFace(
      '@font-face { font-family: "SF Pro Text"; font-weight: 600; font-style: italic; src: url("/f/sf-semibold.woff2") format("woff2"), url(/f/sf-semibold.woff) format("woff"); }',
      "https://www.example.test/css/main.css",
    );
    expect(face).toEqual({
      family: "SF Pro Text",
      file: { url: "https://www.example.test/f/sf-semibold.woff2", weight: "600", style: "italic", format: "woff2" },
    });
    expect(fontKey('"SF Pro Text"')).toBe("sfprotext");
    expect(parseFontFace("@font-face { font-family: X; src: local(Arial); }", "https://x.test/")).toBeNull();
  });
});
