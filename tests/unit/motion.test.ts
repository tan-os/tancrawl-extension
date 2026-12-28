import { describe, expect, it } from "vitest";
import { bends, generateMotionJs, introKeys, isSetupOnly, lerpValue, mapMotionUrls, needsViewport, normalizeValues, parseStyle, scrollKeys, simplify, smooth, type MotionCapture } from "../../lib/shared/motion";
import { buildExportFiles } from "../../lib/shared/export-format";
import { DEFAULT_EXPORT_OPTIONS } from "../../lib/shared/types";
import { collectPageCss } from "../../lib/content/style-capture";
import { fakeCapture, mount } from "./helpers";

const at = (y: number, v: string | null, duration = 0, hard = false) => ({ y, v, delay: 10, duration, hard });

describe("motion values", () => {
  it("interpolates values of the same shape only", () => {
    expect(lerpValue("translate(0px, 10px)", "translate(100px, 20px)", 0.5)).toBe("translate(50px, 15px)");
    expect(lerpValue("0", "50%", 0.5)).toBe("25%");
    expect(lerpValue("10px", "50%", 0.5)).toBeNull();
    expect(lerpValue("hidden", "visible", 0.5)).toBeNull();
    expect(lerpValue("#131313", "#151515", 0.5)).toBeNull();
    expect(lerpValue(null, "1", 0.5)).toBeNull();
  });
  it("splits style text without breaking urls and functions", () => {
    const s = parseStyle('background: url("data:a;b,c"); --x: calc(1px * (2 + 3)); opacity: 0');
    expect([...s]).toEqual([["background", 'url("data:a;b,c")'], ["--x", "calc(1px * (2 + 3))"], ["opacity", "0"]]);
    expect(parseStyle(null).size).toBe(0);
  });
  it("gives transforms, insets and colors a common shape", () => {
    expect(normalizeValues("s:transform", ["none", "translateY(10px)", "translate(0px, 4px) scale(0.5)"])).toEqual([
      "translate(0px, 0px) scale(1, 1)", "translate(0px, 10px) scale(1, 1)", "translate(0px, 4px) scale(0.5, 0.5)",
    ]);
    expect(normalizeValues("s:clip-path", ["inset(0px 0px 10%)", "inset(0%)"])).toEqual(["inset(0px 0px 10% 0px)", "inset(0% 0% 0% 0%)"]);
    expect(normalizeValues("s:color", ["rgb(1, 2, 3)", "rgba(1, 2, 3, 0.5)"])[0]).toBe("rgba(1, 2, 3, 1)");
  });
});

describe("motion keys", () => {
  it("reduces a linear scrub to its ends", () => {
    const samples = [0, 100, 200, 300].map((y) => at(y, `translateX(${y}px)`));
    expect(scrollKeys("s:transform", samples)).toEqual([[0, "translate(0px, 0px)"], [300, "translate(300px, 0px)"]]);
  });
  it("turns an isolated change into a timed one", () => {
    expect(scrollKeys("s:opacity", [at(0, "0"), at(100, "0"), at(200, "1", 400), at(300, "1")])).toEqual([[0, "0"], [150, "1", 400, 10]]);
  });
  it("applies pins at once, where they happen", () => {
    expect(scrollKeys("s:position", [at(0, "relative"), at(100, "fixed", 300, true), at(200, "fixed")])).toEqual([[0, "relative"], [100, "fixed", 0, 0]]);
  });
  it("ignores values that never change", () => {
    expect(scrollKeys("s:opacity", [at(0, "1"), at(100, "1")])).toEqual([]);
  });
  it("follows eased curves without overshooting", () => {
    const eased = smooth([0, 1, 2, 3, 4].map((i) => [i * 100, `${i * i * 10}px`]));
    const mid = eased.find((k) => k[0] === 250)!;
    expect(Math.abs(parseFloat(mid[1]!) - 62.5)).toBeLessThan(2);
    const flat = smooth([[0, "0px"], [100, "0px"], [200, "50px"], [300, "50px"]]).map((k) => parseFloat(k[1]!));
    expect(Math.min(...flat)).toBe(0);
    expect(Math.max(...flat)).toBe(50);
    expect(bends("s:width", at(0, "0px"), at(100, "10px"), at(200, "100px"))).toBe(true);
    expect(bends("s:width", at(0, "0px"), at(100, "50px"), at(200, "100px"))).toBe(false);
  });
  it("keeps pauses in the opening animation", () => {
    const keys = introKeys("s:opacity", [[0, "0"], [500, "0.1"], [516, "0.2"], [532, "0.3"]]);
    expect(keys[0]).toEqual([0, "0"]);
    expect(keys).toContainEqual([484, "0"]);
    expect(keys.at(-1)).toEqual([532, "0.3"]);
    expect(simplify([[0, "a"], [5, "a"], [9, "a"]])).toEqual([[0, "a"], [9, "a"]]);
  });
});

describe("motion export", () => {
  const motion: MotionCapture = {
    viewport: { width: 1000, height: 700 }, scrollMax: 500, intro: [], loops: [], canvases: [], videos: [],
    scroll: [{ m: "1", p: "s:opacity", k: [[0, "0"], [500, "1"]] }, { m: "2", p: "s:position", k: [[0, "relative"], [90, "fixed", 0, 0]] }],
    frames: { "canvas-1-001.webp": `data:image/webp;base64,${btoa("abc")}` },
  };
  const base = fakeCapture();
  const build = (options = DEFAULT_EXPORT_OPTIONS) =>
    buildExportFiles(
      fakeCapture({ motion, pageAttributes: { class: 'a "b"' }, styles: { ...base.styles, pageCss: [".x { mask-image: url(\"https://example.test/m.svg\"); }"] } }),
      options, [{ url: "https://example.test/m.svg", localPath: "assets/m.svg", data: new Uint8Array([60]), mimeType: "image/svg+xml" }],
    ).files;
  it("ships the player, the page's rules and frames, and embeds masks", () => {
    const files = build();
    expect(files["animation/motion.js"]).toContain("NOT the original JavaScript");
    expect(files["index.html"]).toContain('<html class="a &quot;b&quot;">');
    expect(files["index.html"]).toMatch(/viewport\.js[\s\S]*styles\.css[\s\S]*motion\.js/);
    expect(files["styles.css"]).toContain('url("data:image/svg+xml;base64,PA==")');
    expect(files["styles.css"]).not.toContain("Computed CSS");
    expect(files["animation/frames/canvas-1-001.webp"]).toEqual(new Uint8Array([97, 98, 99]));
  });
  it("only ties a clone to its window size when positions depend on it", () => {
    const scroll = (p: string, k: MotionCapture["scroll"][0]["k"]) => needsViewport({ ...motion, scroll: [{ m: "1", p, k }] });
    expect(scroll("a:class", [[0, ""], [80, "stuck", 0, 0]])).toBe(false);
    expect(scroll("s:transform", [[0, "translate(0px, 20px)"], [80, "translate(0px, 0px)", 400, 0]])).toBe(false);
    expect(scroll("s:transform", [[0, "translate(0px, 20px)"], [80, "translate(0px, 90px)"]])).toBe(true);
    expect(needsViewport(motion)).toBe(true);
  });
  it("does not take one-time setup for animation", () => {
    const none = { scroll: [], loops: [], canvases: [], videos: [] };
    expect(isSetupOnly({ ...none, intro: [{ m: "1", p: "s:width", k: [[0, null], [9, "10px"]] }] })).toBe(true);
    expect(isSetupOnly({ ...none, intro: [{ m: "1", p: "a:class", k: [[0, null], [9, "loaded"]] }] })).toBe(false);
    expect(isSetupOnly({ ...none, intro: [{ m: "1", p: "s:opacity", k: [[0, "0"], [9, "0.4"], [20, "1"]] }] })).toBe(false);
  });
  it("falls back to computed CSS without animations", () => {
    const files = build({ ...DEFAULT_EXPORT_OPTIONS, includeAnimations: false });
    expect(files["animation/motion.js"]).toBeUndefined();
    expect(files["styles.css"]).toContain("Computed CSS");
  });
  it("points recorded images at downloaded files", () => {
    const m = { ...motion, scroll: [{ m: "1", p: "s:background-image", k: [[0, "none"], [9, 'url("https://x.test/a.png")', 200, 0]] }] } as MotionCapture;
    expect(mapMotionUrls(m, (v) => v.replace("https://x.test/", "assets/")).scroll[0]!.k).toEqual([[0, "none"], [9, 'url("assets/a.png")', 200, 0]]);
  });
  it("generates valid scripts", () => {
    for (const js of [generateMotionJs(motion, "/* x */"), String(build()["animation/viewport.js"])]) {
      const script = document.createElement("script");
      script.type = "text/plain";
      script.textContent = js;
      expect(js).not.toContain("</script");
      expect(js.split("{").length).toBe(js.split("}").length);
    }
  });
  it("collects whole stylesheets with their context", () => {
    mount("<p></p>", "@media (min-width: 1px) { .later.open { color: red; } } .unused { color: blue; }");
    const css = collectPageCss(document)!.join("\n");
    expect(css).toContain(".later.open");
    expect(css).toContain("@media (min-width: 1px)");
    expect(css).toContain(".unused");
  });
});
