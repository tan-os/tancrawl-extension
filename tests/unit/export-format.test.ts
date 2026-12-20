import { describe, expect, it } from "vitest";
import { buildClipboardText, buildExportFiles, rewriteUrls } from "../../lib/shared/export-format";
import { GENERATED_JS_BANNER, generateComponentJs } from "../../lib/shared/scaffold";
import { DEFAULT_EXPORT_OPTIONS } from "../../lib/shared/types";
import { fakeCapture } from "./helpers";

describe("rewriteUrls", () => {
  it("rewrites only whole URLs, including &amp;-escaped variants", () => {
    const map = new Map([["https://x.test/a.png", "assets/a.png"], ["https://x.test/i.png?a=1&b=2", "assets/i.png"]]);
    const text = `<img src="https://x.test/a.png"><img src="https://x.test/a.png?v=2"><img src="https://x.test/i.png?a=1&amp;b=2"> url("https://x.test/a.png")`;
    const out = rewriteUrls(text, map);
    expect(out).toContain('<img src="assets/a.png">');
    expect(out).toContain('src="https://x.test/a.png?v=2"');
    expect(out).toContain('src="assets/i.png"');
    expect(out).toContain('url("assets/a.png")');
    expect(rewriteUrls('url("https://x.test/a.png")', map, "../")).toBe('url("../assets/a.png")');
  });
});

describe("clipboard", () => {
  it("produces HTML only, or HTML + <style>, without JS when none is needed", () => {
    const c = fakeCapture();
    const html = buildClipboardText(c, "html");
    expect(html).toContain("<!-- Captured element");
    expect(html).not.toContain("<style>");
    const both = buildClipboardText(c, "html-css");
    expect(both.indexOf("</div>")).toBeLessThan(both.indexOf("<style>"));
    expect(both).toContain(".wec-capture-abc12 {");
    expect(both).not.toContain("<script>");
    const refs = buildClipboardText(c, "html-css-assets");
    expect(refs).toContain("Asset references (3)");
  });

  it("appends generated JS in a clearly labelled script section", () => {
    const c = fakeCapture({ behavior: [{ kind: "disclosure", target: "button", controls: "menu", description: "" }] });
    const text = buildClipboardText(c, "html-css");
    expect(text).toContain("generated reconstruction code, not the site's original source");
    expect(text).toContain(GENERATED_JS_BANNER);
  });
});

describe("buildExportFiles", () => {
  it("builds the package, rewrites downloaded asset paths and omits empty files", () => {
    const c = fakeCapture();
    const data = new Uint8Array([1, 2, 3]);
    const { files, assets } = buildExportFiles(
      c,
      { ...DEFAULT_EXPORT_OPTIONS, selectedAssetIds: ["a1", "a2", "a3"] },
      [
        { url: "https://example.test/img/a.png?v=1&x=2", localPath: "assets/a.png", data, mimeType: "image/png" },
        { url: "https://example.test/img/bg.png", localPath: "assets/bg.png", data, mimeType: "image/png" },
      ],
      [],
      new Map([["https://cdn.other.test/x.png", "Not downloaded: CORS"]]),
    );
    expect(Object.keys(files).sort()).toEqual(["README.md", "assets/a.png", "assets/bg.png", "capture-metadata.json", "index.html", "styles.css"]);
    expect(files["index.html"]).toContain('src="assets/a.png"');
    expect(files["index.html"]).toContain('<link rel="stylesheet" href="styles.css">');
    expect(files["index.html"]).not.toContain("component.js");
    expect(files["styles.css"]).toContain('url("assets/bg.png")');
    expect(files["styles.css"]).toMatch(/Source CSS[\s\S]*Computed CSS/);
    const meta = JSON.parse(files["capture-metadata.json"] as string);
    expect(meta.pageUrl).toBe("https://example.test/page");
    expect(meta.limitations).toContain("Example limitation");
    expect(assets.find((a) => a.id === "a3")).toMatchObject({ downloaded: false, warning: "Not downloaded: CORS" });
    expect(files["README.md"]).toContain("https://cdn.other.test/x.png");
    expect(files["README.md"]).toContain("not a copy of the site's original source code");
  });

  it("adds keyframes, web-animation replay and labelled component.js when present", () => {
    const c = fakeCapture({
      keyframesCss: ['@keyframes spin { to { background: url("https://example.test/img/bg.png"); } }'],
      behavior: [{ kind: "tabs", target: "button", controls: "p1", description: "" }],
      animations: [{ source: "web-animations-api", target: ".wec-n1", duration: 500, keyframes: [{ offset: 0, opacity: "0" }, { offset: 1, opacity: "1" }], runtime: true }],
    });
    const { files } = buildExportFiles(c, { ...DEFAULT_EXPORT_OPTIONS, selectedAssetIds: ["a2"] }, [
      { url: "https://example.test/img/bg.png", localPath: "assets/bg.png", data: new Uint8Array(), mimeType: "image/png" },
    ]);
    expect(files["animation/keyframes.css"]).toContain('url("../assets/bg.png")');
    expect(files["animation/web-animations.js"]).toContain(GENERATED_JS_BANNER);
    expect(files["component.js"]).toContain(GENERATED_JS_BANNER);
    expect(files["component.js"]).toContain('role="tab"');
    expect(files["index.html"]).toContain('<script src="component.js"></script>');
    expect(files["index.html"]).toContain("animation/keyframes.css");
  });
});

describe("generateComponentJs", () => {
  it("returns null when nothing can be inferred and there are no notes", () => {
    expect(generateComponentJs(fakeCapture(), "")).toBeNull();
  });
  it("emits TODO comments for user notes instead of inventing behavior", () => {
    const js = generateComponentJs(fakeCapture(), "Button opens a menu\n*/ alert(1)")!;
    expect(js).toContain(GENERATED_JS_BANNER);
    expect(js).toContain("NOT the original JavaScript");
    expect(js).toContain("// TODO");
    expect(js).toContain("// - Button opens a menu");
    expect(js).not.toContain("*/ alert");
    expect(js).not.toContain("addEventListener");
  });
});
