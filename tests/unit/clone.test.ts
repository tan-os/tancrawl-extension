import { describe, expect, it } from "vitest";
import { captureDom } from "../../lib/content/dom-capture";
import { createClassRegistry, fluidViewportMultiples, generateInteractionCss, unlockPageScroll } from "../../lib/content/style-capture";
import { rangeCoversText } from "../../lib/content/remote-sheets";
import { buildExportFiles } from "../../lib/shared/export-format";
import { cloneFileName } from "../../lib/shared/export-runner";
import { DEFAULT_EXPORT_OPTIONS } from "../../lib/shared/types";
import { fakeCapture, settings } from "./helpers";

describe("cloneFileName", () => {
  const name = (pageTitle: string, pageUrl = "https://example.test/") => cloneFileName(fakeCapture({ pageTitle, pageUrl }));
  it("uses the page title with .tancrawl", () => {
    expect(name("Apple")).toBe("Apple.tancrawl.zip");
    expect(name("Flex | #1 Enterprise Contact Center Solution in Tanzania")).toBe("Flex - #1 Enterprise Contact Center Solution in Tanzania.tancrawl.zip");
    expect(name("Fléx 日本語")).toBe("Fléx 日本語.tancrawl.zip");
  });
  it("stays a safe file name", () => {
    expect(name("../../etc/passwd")).not.toMatch(/[/\\]|^\./);
    expect(name("a\u0000b\u202Ec\n")).toBe("a b c.tancrawl.zip");
    expect(name("x".repeat(500)).length).toBeLessThan(140);
  });
  it("falls back to the host when there is no title", () => {
    expect(name("  ")).toBe("example.test.tancrawl.zip");
    expect(name("???", "nonsense")).toBe("page.tancrawl.zip");
  });
});

describe("clone fidelity helpers", () => {
  it("matches unicode-range against text", () => {
    expect(rangeCoversText("U+0000-00FF, U+0131", "Hello")).toBe(true);
    expect(rangeCoversText("U+0400-045F", "Hello")).toBe(false);
    expect(rangeCoversText("U+4??", "Привет")).toBe(true);
    expect(rangeCoversText("", "Hello")).toBe(true);
  });
  it("expresses whole-viewport slider sizes in vw", () => {
    const decls: [string, string][] = [["width", "10080px"], ["transform", "matrix(1, 0, 0, 1, -4320, 0)"], ["height", "1440px"]];
    fluidViewportMultiples(decls, 1440);
    expect(decls).toEqual([["width", "700vw"], ["transform", "translate(-300vw, 0px)"], ["height", "1440px"]]);
    const other: [string, string][] = [["width", "436px"], ["transform", "matrix(1, 0, 0, 1, 0, 20)"]];
    fluidViewportMultiples(other, 1440);
    expect(other).toEqual([["width", "436px"], ["transform", "matrix(1, 0, 0, 1, 0, 20)"]]);
  });
  it("does not map scrollbar or placeholder states onto elements", () => {
    document.body.innerHTML = '<div class="a"><input></div>';
    const el = document.querySelector(".a")!;
    const dom = captureDom(el, settings());
    const rule = (selector: string) => ({ selector, cssText: `${selector} { color: red; }`, context: [], stylesheet: "x", statePseudo: ["hover", "focus"] });
    const css = generateInteractionCss(
      ["::-webkit-scrollbar-thumb:hover", ":focus::placeholder", ".a:hover::before", ".a:hover"].map(rule),
      dom.pairs, createClassRegistry(dom.pairs, "r"), ["hover", "focus"],
    );
    expect(css).not.toMatch(/scrollbar|placeholder/);
    expect(css).toContain(".r:hover::before {");
    expect(css).toContain(".r:hover {");
  });
  it("lifts scroll locks from a cloned page", () => {
    document.body.style.cssText = "overflow-x: hidden; overflow-y: hidden; position: fixed; top: -300px";
    const clone = document.createElement("body");
    clone.style.cssText = document.body.style.cssText;
    expect(unlockPageScroll(document.body, clone)).toBe("hidden");
    expect(clone.style.getPropertyValue("overflow")).toBe("visible");
    expect(clone.style.getPropertyPriority("overflow")).toBe("important");
    expect(clone.style.position).toBe("relative");
    document.body.removeAttribute("style");
    const css = (pageOverflowX?: "hidden") => String(buildExportFiles(fakeCapture({ pageOverflowX }), DEFAULT_EXPORT_OPTIONS, [], [], new Map()).files["styles.css"]);
    expect(css("hidden")).toContain("overflow: hidden auto !important");
    expect(css()).not.toContain("html:root");
  });
  it("exports a non-default base font size", () => {
    const css = (rootFontSize?: string) => String(buildExportFiles(fakeCapture({ rootFontSize }), DEFAULT_EXPORT_OPTIONS, [], [], new Map()).files["styles.css"]);
    expect(css("10px")).toContain("html { font-size: 10px; }");
    expect(css("16px")).not.toContain("html {");
    expect(css()).not.toContain("html {");
  });
});
