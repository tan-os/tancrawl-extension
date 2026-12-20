import { describe, expect, it } from "vitest";
import { aiPrompt, contrastRatio, designTokens, elementRole, rootDeclarations } from "../../lib/shared/ai-prompt";
import { fakeCapture, fakeSummary } from "./helpers";

const link = () =>
  fakeCapture({
    pageUrl: "https://www.apple.com/",
    pageTitle: "Apple",
    viewport: { width: 1767, height: 900 },
    element: {
      tagName: "a",
      classNames: ["tile-link"],
      attributes: { class: "tile-link", href: "/iphone/", "aria-hidden": "true", tabindex: "-1" },
      selector: ".tile-link",
      selectorMatchCount: 1,
      hierarchy: ["body", "main", "div.tile-wrapper"],
      childCount: 0,
      nodeCount: 1,
      html: '<a class="tile-link wec-capture-abc12" href="/iphone/" aria-hidden="true" tabindex="-1"></a>',
      rect: { x: 0, y: 44, width: 1767.5, height: 691.99 },
      summary: {
        ...fakeSummary,
        tag: "a", display: "block", position: "absolute", zIndex: "3", cursor: "pointer", fontWeight: "400",
        color: "rgb(0, 102, 204)", backgroundColor: "rgba(0, 0, 0, 0)", borderRadius: "0px", padding: ["0px", "0px", "0px", "0px"],
      },
    },
    styles: {
      computedCss: ".wec-capture-abc12 {\n  display: block;\n  position: absolute;\n  top: 0px;\n  width: 100%;\n  height: 100%;\n  background-color: rgb(255, 255, 255); /* effective background inherited from ancestor <body> */\n}",
      sourceCss: [],
      sourceRules: [
        { selector: ".tile-link", cssText: ".tile-link { color: var(--sk-body-link-color, #06c); }", context: [], stylesheet: "a.css", statePseudo: [] },
        { selector: ".tile-link:hover", cssText: ".tile-link:hover { text-decoration: underline; }", context: [], stylesheet: "a.css", statePseudo: ["hover"] },
      ],
      interactionCss: "/* from .tile-link:hover (a.css) */\n.wec-capture-abc12:hover { text-decoration: underline; }",
      customProperties: { "--sk-body-link-color": "rgb(0, 102, 204)" },
      fontFaces: [],
      inaccessibleStylesheets: [],
      tailwindSuggestions: ["block", "absolute", "w-full", "h-full"],
      warnings: [],
    },
    assets: [],
  });

describe("aiPrompt", () => {
  it("builds a rebuild prompt from the selected element", () => {
    const p = aiPrompt(link());
    expect(p).toMatch(/^Build this UI component so it looks and behaves exactly as it does on the page: Apple \(https:\/\/www\.apple\.com\/\)\./);
    expect(p).toContain("Reproduce it as it is on the page");
    expect(p).toContain("It was laid out in a 1767 × 900px viewport and must look identical at that width.");
    expect(p).not.toMatch(/substitute a close equivalent|sensible states|capture-time artifact/);
    expect(p).toContain("| Viewport | `1767 × 900px` |");
    expect(p).toContain("| Placement | `body › main › div.tile-wrapper › div.card` |");
    expect(p).toContain('- "(no text)" → `/iphone/`');
    expect(p).toContain("# a — `.tile-link`");
    expect(p).toContain("A `<a>` element, rendered at 1767.5px × 691.99px, with the `link` role.");
    expect(p).toContain("| Role | `link (implicit)` |");
    expect(p).toContain("- `--sk-body-link-color` (captured value: `rgb(0, 102, 204)`)");
    expect(p).toContain("| width | `100%` |");
    expect(p).toContain("| position | `absolute` |");
    expect(p).toContain("| cursor | `pointer` |");
    expect(p).toContain("&:hover { text-decoration: underline; }");
    expect(p).toContain("Contrast ratio 5.57:1 — passes AA");
    expect(p).toContain("`tabindex`: `-1`");
    expect(p).toContain("⚠️ Interactive element has no accessible name");
    expect(p).toContain('class="block absolute w-full h-full"');
    expect(p).toContain('<a class="tile-link wec-capture-abc12" href="/iphone/"');
  });

  it("reflects whichever element is selected", () => {
    const p = aiPrompt(fakeCapture());
    expect(p).toContain("# div — `div.card`");
    expect(p).toContain("`generic` role");
    expect(p).toContain("| padding | `24px 16px` |");
    expect(p).toContain("Do not invent states");
    expect(p).toContain("- image: `https://example.test/img/a.png?v=1&x=2` (img[src])");
    expect(p).toContain("must look identical at the size given under Page context");
    expect(p).toContain("1 image without an `alt` attribute");
    expect(p).toContain("No Tailwind equivalent was suggested for this element; use the CSS values.");
    expect(p).not.toContain("## Design tokens");
  });
});

describe("ai-prompt helpers", () => {
  it("computes WCAG contrast", () => {
    expect(contrastRatio("rgb(0, 0, 0)", "rgb(255, 255, 255)")).toBe(21);
    expect(contrastRatio("#777", "#fff")).toBeCloseTo(4.48, 1);
    expect(contrastRatio("nonsense", "#fff")).toBeNull();
  });

  it("derives roles", () => {
    expect(elementRole("a", { href: "/" })).toEqual({ role: "link", explicit: false });
    expect(elementRole("div", { role: "tab" })).toEqual({ role: "tab", explicit: true });
    expect(elementRole("input", { type: "checkbox" })).toEqual({ role: "checkbox", explicit: false });
    expect(elementRole("h2", {})).toEqual({ role: "heading", explicit: false });
  });

  it("reads root declarations and tokens", () => {
    const c = link();
    expect(rootDeclarations(c).get("width")).toBe("100%");
    expect(designTokens(c)).toEqual(["--sk-body-link-color"]);
  });
});
