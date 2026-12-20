import { describe, expect, it } from "vitest";
import {
  DefaultStyles,
  collectCustomProperties,
  collectSourceRules,
  createClassRegistry,
  generateComputedCss,
  generateInteractionCss,
  lastCompound,
  renderSourceCss,
  selectFontFaces,
  selectKeyframes,
  splitSelectorList,
  stripStatePseudos,
} from "../../lib/content/style-capture";
import { captureDom } from "../../lib/content/dom-capture";
import { mount, settings } from "./helpers";

describe("selector utilities", () => {
  it("strips state pseudo-classes and pseudo-elements for matching", () => {
    expect(stripStatePseudos(".btn:hover")).toEqual({ stripped: ".btn", states: ["hover"] });
    expect(stripStatePseudos(".a > :focus-visible").stripped).toBe(".a > *");
    expect(stripStatePseudos(".a:hover::before").stripped).toBe(".a");
    expect(stripStatePseudos("li:hover:not(.x)").stripped).toBe("li:not(.x)");
  });
  it("splits selector lists on top-level commas only", () => {
    expect(splitSelectorList(".a, .b:is(.c, .d), [data-x='1,2']")).toEqual([".a", ".b:is(.c, .d)", "[data-x='1,2']"]);
  });
  it("finds the last compound selector", () => {
    expect(lastCompound(".card:hover .title")).toBe(".title");
    expect(lastCompound(".nav > a:hover")).toBe("a:hover");
  });
});

describe("collectSourceRules", () => {
  const css = `
    .card { color: rgb(1, 2, 3); }
    .card .title { font-weight: 700; }
    .unrelated { color: red; }
    .card:hover { background: url(img/hover.png); }
    @media (min-width: 600px) { .card { padding: 10px; } }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes unused { from { opacity: 0; } to { opacity: 1; } }
    @font-face { font-family: "Brand"; src: url(fonts/brand.woff2) format("woff2"); }
    .title { animation: spin 1s linear infinite; font-family: Brand, sans-serif; color: var(--accent); }
  `;

  it("collects matching rules with media context, states, keyframes and fonts", () => {
    mount(`<div class="card" style="--accent: rgb(9, 9, 9)"><h2 class="title">T</h2></div><p class="unrelated"></p>`, css);
    const el = document.querySelector(".card")!;
    const r = collectSourceRules(document, el, [], 10_000);
    const sels = r.rules.map((x) => x.selector);
    expect(sels).toEqual(expect.arrayContaining([".card", ".card .title", ".card:hover", ".title"]));
    expect(sels).not.toContain(".unrelated");
    const media = r.rules.find((x) => x.context.length);
    expect(media?.context[0]).toMatch(/@media/);
    expect(r.rules.find((x) => x.selector === ".card:hover")!.statePseudo).toEqual(["hover"]);
    expect(r.rules.find((x) => x.selector === ".card:hover")!.cssText).toContain(new URL("img/hover.png", location.href).href);
    expect([...r.keyframes.keys()]).toEqual(["spin", "unused"]);
    const kf = selectKeyframes(r.keyframes, new Set(), r.rules);
    expect([...kf.keys()]).toEqual(["spin"]);
    expect(selectFontFaces(r.fontFaces, new Set(["brand"]))).toHaveLength(1);
    const blocks = renderSourceCss(r.rules);
    expect(blocks.join("\n")).toMatch(/@media \(min-width: 600px\) \{\n\s+\.card/);
    expect(collectCustomProperties(el, r.rules.map((x) => x.cssText))).toEqual({ "--accent": "rgb(9, 9, 9)" });
  });

  it("skips cross-origin stylesheets that throw SecurityError and reports them", () => {
    mount(`<div class="card"></div>`);
    const throwing = {
      href: "https://cdn.other.test/x.css",
      disabled: false,
      get cssRules(): CSSRuleList {
        throw new DOMException("blocked", "SecurityError");
      },
    } as unknown as CSSStyleSheet;
    const fakeDoc = { styleSheets: [throwing], adoptedStyleSheets: [], baseURI: location.href } as unknown as Document;
    const r = collectSourceRules(fakeDoc, document.querySelector(".card")!, [], 100);
    expect(r.inaccessible).toEqual(["https://cdn.other.test/x.css"]);
    expect(r.rules).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/could not be read/);
  });

  it("maps interaction-state rules onto generated classes", () => {
    mount(`<nav class="nav"><a class="link" href="#">a</a></nav>`, `.nav .link:hover { color: blue; } .nav:hover .link { color: green; }`);
    const nav = document.querySelector(".nav")!;
    const dom = captureDom(nav, settings());
    const reg = createClassRegistry(dom.pairs, "wec-capture-t");
    const src = collectSourceRules(document, nav, [], 100);
    const css = generateInteractionCss(src.rules, dom.pairs, reg, ["hover"]);
    expect(css).toContain(".wec-capture-t .wec-n1:hover");
    expect(css).toContain("color: blue");
    expect(css).not.toContain("green"); // state on an ancestor compound stays in source CSS only
  });
});

describe("generateComputedCss", () => {
  it("emits scoped rules, keeps root typography and skips inherited duplicates", () => {
    mount(
      `<div class="box"><span class="label">Hi</span><em class="same">x</em></div>`,
      `.box { display: flex; color: rgb(10, 20, 30); padding: 4px; } .label { color: rgb(200, 0, 0); }`,
    );
    const box = document.querySelector(".box")!;
    const dom = captureDom(box, settings());
    const reg = createClassRegistry(dom.pairs, "wec-capture-t");
    const defaults = new DefaultStyles(document.body);
    const r = generateComputedCss(dom.pairs, reg, settings(), defaults, { "--x": "1px" });
    defaults.dispose();
    const css = r.rules.join("\n");
    expect(css).toMatch(/^\.wec-capture-t \{/);
    expect(css).toContain("--x: 1px;");
    expect(css).toContain("display: flex;");
    expect(css).toContain("color: rgb(10, 20, 30);");
    expect(css).toContain(".wec-capture-t .wec-n1 {");
    expect(css).toContain("color: rgb(200, 0, 0);");
    // <em class="same"> inherits the root color: no duplicate color declaration.
    const em = r.declarationsByIndex.get(2) ?? [];
    expect(em.find(([p]) => p === "color")).toBeUndefined();
    expect(dom.outerClone.classList.contains("wec-capture-t")).toBe(true);
  });
});
