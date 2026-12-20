import { describe, expect, it } from "vitest";
import { boxShorthand, designMd, htmlToJsx, tailwindMarkup, toScss } from "../../lib/shared/code-formats";
import { fakeCapture } from "./helpers";

describe("code formats", () => {
  it("collapses box values", () => {
    expect(boxShorthand(["0px", "0px", "0px", "0px"])).toBe("0");
    expect(boxShorthand(["8px", "16px", "8px", "16px"])).toBe("8px 16px");
    expect(boxShorthand(["1px", "2px", "3px", "4px"])).toBe("1px 2px 3px 4px");
  });

  it("nests generated CSS under the root class as SCSS", () => {
    const c = fakeCapture();
    c.styles.computedCss = `/* header */\n\n.wec-capture-abc12 {\n  display: block;\n}\n\n.wec-capture-abc12 .wec-n1 {\n  color: red;\n}\n\n.wec-capture-abc12 .wec-n1::before {\n  content: "x";\n}\n\n.wec-capture-abc12::after {\n  content: "y";\n}`;
    const scss = toScss(c);
    expect(scss).toContain(".wec-capture-abc12 {\n  display: block;");
    expect(scss).toContain("  .wec-n1 {\n    color: red;\n  }");
    expect(scss).toContain('.wec-n1::before {\n    content: "x";');
    expect(scss).toContain('&::after {\n    content: "y";');
    expect(scss).not.toContain("header");
  });

  it("converts HTML to JSX attributes, styles, void and boolean elements", () => {
    const jsx = htmlToJsx(
      `<div class="a" style="margin-top: 4px; --x: 1" data-id="1" aria-label="L" tabindex="0"><label for="i">A {b} &amp; c</label><input id="i" readonly=""><svg viewBox="0 0 1 1"><path stroke-width="2" fill-rule="evenodd"></path></svg><video muted="" playsinline=""></video></div>`,
    );
    expect(jsx).toContain('className="a"');
    expect(jsx).toContain('style={{ marginTop: "4px", "--x": "1" }}');
    expect(jsx).toContain('data-id="1"');
    expect(jsx).toContain('aria-label="L"');
    expect(jsx).toContain('tabIndex="0"');
    expect(jsx).toContain('htmlFor="i"');
    expect(jsx).toContain("A {'{'}b{'}'} &amp; c");
    expect(jsx).toContain('<input id="i" readOnly />');
    expect(jsx).toContain('strokeWidth="2"');
    expect(jsx).toContain('fillRule="evenodd"');
    expect(jsx).toContain('viewBox="0 0 1 1"');
    expect(jsx).toContain("<video muted playsInline />");
    expect(jsx).toContain("export function CapturedElement()");
    expect(jsx).toContain("not the site's original component");
  });

  it("produces Tailwind hints and DESIGN.md", () => {
    const c = fakeCapture();
    expect(tailwindMarkup(c)).toContain("No Tailwind");
    c.styles.tailwindSuggestions = ["flex", "items-center"];
    expect(tailwindMarkup(c)).toContain('<div class="flex items-center">');
    c.styles.computedCss = ".x {\n  color: rgb(29, 29, 31);\n  padding: 24px 16px;\n  font-size: 17px;\n  border-radius: 18px;\n}";
    const md = designMd(c);
    expect(md).toContain("# Design notes — div.card");
    expect(md).toContain("| Font | SF Pro Text (600 Semibold) |");
    expect(md).toContain("`rgb(29, 29, 31)`");
    expect(md).toContain("`24px`");
    expect(md).toContain("`18px`");
  });
});
