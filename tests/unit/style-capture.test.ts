import { describe, expect, it } from "vitest";
import {
  DefaultStyles,
  collectCustomProperties,
  collectSourceRules,
  createClassRegistry,
  generateComputedCss,
  generateInteractionCss,
  lastCompound,
  makeFluid,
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

describe("makeFluid", () => {
  const box = (w: number, clientW = w) => {
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetWidth", { value: w });
    Object.defineProperty(el, "clientWidth", { value: clientW });
    return el;
  };
  const style = (o: Record<string, string>) =>
    ({ position: "static", boxSizing: "content-box", paddingLeft: "0px", paddingRight: "0px",
       borderLeftWidth: "0px", borderRightWidth: "0px", marginLeft: "0px", marginRight: "0px", ...o }) as unknown as CSSStyleDeclaration;

  it("drops the page root's pixel width and height", () => {
    const decls: [string, string][] = [["width", "1440px"], ["height", "5884px"], ["margin", "0px"]];
    makeFluid(decls, box(1440), style({}), null, null, true);
    expect(decls).toEqual([["margin", "0px"]]);
  });

  it("turns a width that fills the parent into 100%", () => {
    const decls: [string, string][] = [["width", "1400px"]];
    const parentCs = style({ paddingLeft: "20px", paddingRight: "20px" });
    makeFluid(decls, box(1400), style({ boxSizing: "border-box" }), box(1440), parentCs, false);
    expect(decls).toEqual([["width", "100%"]]);
  });

  it("keeps content-box padding out of the fluid width", () => {
    const decls: [string, string][] = [["width", "1400px"]];
    makeFluid(decls, box(1440), style({ paddingLeft: "20px", paddingRight: "20px" }), box(1440), style({}), false);
    expect(decls).toEqual([["width", "calc(100% - 40px)"]]);
  });

  it("re-centres blocks centred with auto margins", () => {
    const decls: [string, string][] = [["width", "980px"], ["margin-left", "230px"], ["margin-right", "230px"]];
    makeFluid(decls, box(980), style({ marginLeft: "230px", marginRight: "230px" }), box(1440), style({}), false);
    expect(decls).toEqual([["width", "980px"], ["margin-left", "auto"], ["margin-right", "auto"]]);
  });

  it("leaves narrower elements alone", () => {
    const narrow: [string, string][] = [["width", "300px"]];
    makeFluid(narrow, box(300), style({}), box(1440), style({}), false);
    expect(narrow).toEqual([["width", "300px"]]);
  });

  it("makes absolute layers spanning their offset parent 100%", () => {
    const parent = box(1440);
    const el = box(1440);
    Object.defineProperty(el, "offsetParent", { value: parent });
    const abs: [string, string][] = [["width", "1440px"]];
    makeFluid(abs, el, style({ position: "absolute" }), parent, style({}), false);
    expect(abs).toEqual([["width", "100%"]]);
    const small = box(200);
    Object.defineProperty(small, "offsetParent", { value: parent });
    const keep: [string, string][] = [["width", "200px"]];
    makeFluid(keep, small, style({ position: "absolute" }), parent, style({}), false);
    expect(keep).toEqual([["width", "200px"]]);
  });

  it("turns pixel grid tracks that fill the grid into fr tracks", () => {
    const grid = box(1440);
    const decls: [string, string][] = [["grid-template-columns", "[a] 700px 700px"]];
    makeFluid(decls, grid, style({ display: "grid", columnGap: "40px" }), null, null, false);
    expect(decls).toEqual([["grid-template-columns", "[a] minmax(0, 700fr) minmax(0, 700fr)"]]);
    const partial: [string, string][] = [["grid-template-columns", "300px 300px"]];
    makeFluid(partial, grid, style({ display: "grid", columnGap: "normal" }), null, null, false);
    expect(partial).toEqual([["grid-template-columns", "300px 300px"]]);
  });

  it("keeps absolutely centred layers centred", () => {
    const parent = box(1440);
    const el = box(3008);
    Object.defineProperty(el, "offsetParent", { value: parent });
    const decls: [string, string][] = [["left", "720px"], ["right", "-2288px"]];
    makeFluid(decls, el, style({ position: "absolute" }), parent, style({}), false);
    expect(decls).toEqual([["left", "50%"], ["right", "-2288px"]]);
  });
});
