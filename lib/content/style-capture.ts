// CSS capture: computed-style reconstruction, accessible source rules,
// keyframes, font faces, custom properties and interaction states.
import type { CaptureSettings, InteractionState, SourceRule } from "../shared/types";
import { absolutizeCssUrls, escapeComment } from "../shared/sanitization";
import { isHtml, isTag, type NodePair } from "./dom-capture";
import { rangeCoversText, type RemoteSheets } from "./remote-sheets";

// ---------------------------------------------------------------------------
// Property tables
// ---------------------------------------------------------------------------

const SIDES = ["top", "right", "bottom", "left"] as const;

export const CURATED_PROPERTIES: string[] = [
  "display", "position", "top", "right", "bottom", "left", "z-index", "float", "clear",
  "overflow-x", "overflow-y", "box-sizing",
  "width", "height", "min-width", "min-height", "max-width", "max-height", "aspect-ratio",
  ...SIDES.map((s) => `margin-${s}`), ...SIDES.map((s) => `padding-${s}`),
  "row-gap", "column-gap",
  "flex-direction", "flex-wrap", "justify-content", "align-items", "align-content", "align-self",
  "justify-items", "justify-self", "flex-grow", "flex-shrink", "flex-basis", "order",
  "grid-template-columns", "grid-template-rows", "grid-template-areas", "grid-auto-flow",
  "grid-auto-columns", "grid-auto-rows", "grid-column-start", "grid-column-end", "grid-row-start", "grid-row-end",
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-transform", "text-indent", "text-decoration-line", "text-decoration-color",
  "text-decoration-style", "text-decoration-thickness", "text-underline-offset", "text-shadow",
  "white-space", "text-overflow", "word-break", "overflow-wrap", "vertical-align", "color",
  "-webkit-font-smoothing", "font-feature-settings", "font-variation-settings", "text-wrap",
  "-webkit-line-clamp", "-webkit-box-orient",
  "list-style-type", "list-style-position", "list-style-image",
  "background-color", "background-image", "background-size", "background-position", "background-repeat",
  "background-clip", "-webkit-background-clip", "background-origin", "background-attachment",
  "-webkit-text-fill-color",
  "opacity",
  ...SIDES.map((s) => `border-${s}-width`), ...SIDES.map((s) => `border-${s}-style`), ...SIDES.map((s) => `border-${s}-color`),
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "border-collapse", "border-spacing",
  "outline-width", "outline-style", "outline-color", "outline-offset",
  "box-shadow", "transform", "transform-origin", "filter", "backdrop-filter", "-webkit-backdrop-filter",
  "mix-blend-mode", "isolation", "clip-path", "mask-image", "-webkit-mask-image", "mask-size", "mask-position", "mask-repeat",
  "object-fit", "object-position", "visibility", "cursor", "pointer-events", "user-select",
  "fill", "stroke", "stroke-width",
  "transition-property", "transition-duration", "transition-timing-function", "transition-delay",
  "animation-name", "animation-duration", "animation-timing-function", "animation-delay",
  "animation-iteration-count", "animation-direction", "animation-fill-mode", "animation-play-state",
];

/** Properties used for non-root SVG descendants (geometry lives in attributes). */
const SVG_CHILD_PROPERTIES = [
  "display", "visibility", "opacity", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "color",
  "transform", "transform-origin", "transition-property", "transition-duration", "transition-timing-function",
  "animation-name", "animation-duration", "animation-timing-function", "animation-delay", "animation-iteration-count",
];

const PSEUDO_PROPERTIES = ["content", ...CURATED_PROPERTIES];

export const INHERITED_PROPERTIES = new Set([
  "color", "font-family", "font-size", "font-weight", "font-style", "font-variant", "line-height",
  "letter-spacing", "word-spacing", "text-align", "text-transform", "text-indent", "text-shadow",
  "white-space", "word-break", "overflow-wrap", "visibility", "cursor", "list-style-type",
  "list-style-position", "list-style-image", "-webkit-font-smoothing", "font-feature-settings",
  "font-variation-settings", "text-wrap", "border-collapse", "border-spacing", "fill", "stroke",
  "stroke-width", "fill-opacity", "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-opacity",
  "stroke-dasharray", "stroke-dashoffset", "pointer-events", "-webkit-text-fill-color", "direction",
  "text-decoration-skip-ink", "hyphens", "tab-size", "writing-mode",
]);

/** Typography always emitted on the export root so it survives a new context. */
const ROOT_TYPOGRAPHY = [
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing",
  "color", "text-align", "-webkit-font-smoothing", "text-transform", "white-space",
];

const SIZE_PROPERTIES = new Set(["width", "height"]);
const REPLACED_TAGS = new Set(["img", "svg", "video", "canvas", "iframe", "input", "textarea", "select", "object", "embed", "picture", "audio"]);
const SKIP_STYLE_TAGS = new Set(["script", "style", "noscript", "template", "link", "meta", "title", "head", "source", "track", "br", "wbr"]);

const STATE_PSEUDO_RE = /:(hover|focus-visible|focus-within|focus|active|visited|target|checked|disabled|focus-ring)(?![-\w])/g;
const PSEUDO_ELEMENT_RE = /::?(before|after|placeholder|marker|selection|first-line|first-letter|backdrop|-webkit-[\w-]+|-moz-[\w-]+)(?![-\w])/g;

// ---------------------------------------------------------------------------
// Default (user-agent) styles
// ---------------------------------------------------------------------------

/** Computes UA default styles per tag in an isolated about:blank frame. */
export interface StyleLookup {
  get(prop: string): string;
}

export class DefaultStyles {
  private cache = new Map<string, StyleLookup>();
  private frame: HTMLIFrameElement | null = null;
  private doc: Document | null = null;

  constructor(private readonly mount: Node & ParentNode) {}

  private ensure(): Document | null {
    if (this.doc) return this.doc;
    try {
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.setAttribute("tabindex", "-1");
      frame.style.cssText =
        "position:fixed!important;left:-10000px!important;top:0!important;width:1200px!important;height:800px!important;visibility:hidden!important;border:0!important;pointer-events:none!important;";
      this.mount.appendChild(frame);
      const doc = frame.contentDocument;
      if (!doc) return null;
      try {
        doc.open();
        doc.write("<!DOCTYPE html><html><head></head><body></body></html>");
        doc.close();
      } catch {
        // Trusted Types or CSP may block document.write; the quirks-mode blank doc still works.
      }
      this.frame = frame;
      this.doc = doc;
      return doc;
    } catch {
      return null;
    }
  }

  /** Default computed style for an element of the same namespace + tag. */
  get(el: Element): StyleLookup {
    const ns = el.namespaceURI ?? "";
    const tag = el.localName;
    // Links are only underlined and coloured by the browser when they have an href.
    const isLink = (tag === "a" || tag === "area") && el.hasAttribute("href");
    const key = `${ns}|${tag}${isLink ? "|link" : ""}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const doc = this.ensure();
    let lookup: StyleLookup = { get: () => "" };
    if (doc?.body) {
      let probe: Element;
      let holder: Element = doc.body;
      if (ns === "http://www.w3.org/2000/svg" && tag !== "svg") {
        holder = doc.createElementNS(ns, "svg");
        doc.body.appendChild(holder);
        probe = doc.createElementNS(ns, tag);
      } else {
        probe = ns && ns !== "http://www.w3.org/1999/xhtml" ? doc.createElementNS(ns, tag) : doc.createElement(tag);
      }
      if (isLink) probe.setAttribute("href", "#");
      holder.appendChild(probe);
      // Probes stay attached so their live computed style can be read lazily.
      const cs = doc.defaultView!.getComputedStyle(probe);
      const memo = new Map<string, string>();
      lookup = {
        get(prop) {
          let v = memo.get(prop);
          if (v === undefined) {
            v = cs.getPropertyValue(prop);
            memo.set(prop, v);
          }
          return v;
        },
      };
    }
    this.cache.set(key, lookup);
    return lookup;
  }

  dispose(): void {
    this.frame?.remove();
    this.frame = null;
    this.doc = null;
    this.cache.clear();
  }
}

// ---------------------------------------------------------------------------
// Generated (computed) CSS
// ---------------------------------------------------------------------------

export interface ClassRegistry {
  rootClass: string;
  /** Return (assigning if needed) the generated class for pair index i. */
  classFor(i: number): string;
  /** Scoped selector for pair index i. */
  selectorFor(i: number): string;
}

export function createClassRegistry(pairs: NodePair[], rootClass: string): ClassRegistry {
  const assigned = new Map<number, string>();
  pairs[0]!.clone.classList.add(rootClass);
  assigned.set(0, rootClass);
  return {
    rootClass,
    classFor(i) {
      let c = assigned.get(i);
      if (!c) {
        c = `wec-n${i}`;
        pairs[i]!.clone.classList.add(c);
        assigned.set(i, c);
      }
      return c;
    },
    selectorFor(i) {
      return i === 0 ? `.${rootClass}` : `.${rootClass} .${this.classFor(i)}`;
    },
  };
}

function isTransparent(v: string): boolean {
  return !v || v === "transparent" || /^rgba\(\s*0,\s*0,\s*0,\s*0\s*\)$/.test(v) || /\/\s*0\)$/.test(v);
}

function shouldIncludeSize(el: Element, cs: CSSStyleDeclaration, parentCs: CSSStyleDeclaration | null, isRoot: boolean): boolean {
  if (isRoot) return true;
  const tag = el.localName;
  if (REPLACED_TAGS.has(tag)) return true;
  if (cs.position === "absolute" || cs.position === "fixed") return true;
  const pd = parentCs?.display ?? "";
  if (pd.includes("flex") || pd.includes("grid")) return true;
  if (/inline-(block|flex|grid)|table-cell/.test(cs.display)) return true;
  if (cs.backgroundImage && cs.backgroundImage !== "none" && el.childElementCount === 0) return true;
  return false;
}

/** The value before layout (`auto`, `50%`, …), where the browser exposes it. */
function specified(el: Element, prop: string): string | undefined {
  if (typeof el.computedStyleMap !== "function") return undefined;
  return el.computedStyleMap().get(prop)?.toString();
}

/** The site set this size itself, rather than leaving it to layout. */
function hasExplicitSize(el: Element, cs: CSSStyleDeclaration, prop: string): boolean {
  if (cs.display === "inline" || cs.display === "contents") return false;
  const v = specified(el, prop);
  return v !== undefined && v !== "auto";
}

type Decls = [string, string, string?][]; // [prop, value, comment]

/** Collapse four longhands into a shorthand when present. */
function compress(decls: Decls): Decls {
  const map = new Map(decls.map((d) => [d[0], d]));
  const out: Decls = [];
  const consumed = new Set<string>();
  const four = (prefix: string, suffix = "") => SIDES.map((s) => `${prefix}${s}${suffix}`);
  const tryBox = (short: string, names: string[]) => {
    if (!names.every((n) => map.has(n))) return;
    const v = names.map((n) => map.get(n)![1]);
    const val = v[0] === v[2] && v[1] === v[3] ? (v[0] === v[1] ? v[0]! : `${v[0]} ${v[1]}`) : v.join(" ");
    out.push([short, val]);
    names.forEach((n) => consumed.add(n));
  };
  tryBox("margin", four("margin-"));
  tryBox("padding", four("padding-"));
  const bw = four("border-", "-width");
  const bs = four("border-", "-style");
  const bc = four("border-", "-color");
  const all = [...bw, ...bs, ...bc];
  if (all.every((n) => map.has(n))) {
    const same = (ns: string[]) => ns.every((n) => map.get(n)![1] === map.get(ns[0]!)![1]);
    if (same(bw) && same(bs) && same(bc)) {
      out.push(["border", `${map.get(bw[0]!)![1]} ${map.get(bs[0]!)![1]} ${map.get(bc[0]!)![1]}`]);
      all.forEach((n) => consumed.add(n));
    }
  }
  const radii = ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
  if (radii.every((n) => map.has(n)) && radii.every((n) => !map.get(n)![1].includes(" "))) {
    const v = radii.map((n) => map.get(n)![1]);
    out.push(["border-radius", v.every((x) => x === v[0]) ? v[0]! : v.join(" ")]);
    radii.forEach((n) => consumed.add(n));
  }
  return [...decls.filter((d) => !consumed.has(d[0])), ...out];
}

function renderRule(selector: string, decls: Decls, header?: string): string {
  const lines = decls.map(([p, v, c]) => `  ${p}: ${v};${c ? ` /* ${escapeComment(c)} */` : ""}`);
  return `${header ? `/* ${escapeComment(header)} */\n` : ""}${selector} {\n${lines.join("\n")}\n}`;
}

export interface ComputedCssResult {
  rules: string[];
  /** Root-rule declarations (for Tailwind suggestions). */
  declarationsByIndex: Map<number, Decls>;
  usedFontFamilies: Set<string>;
  usedAnimationNames: Set<string>;
  warnings: string[];
}

export function generateComputedCss(
  pairs: NodePair[],
  registry: ClassRegistry,
  settings: CaptureSettings,
  defaults: DefaultStyles,
  customProperties: Record<string, string>,
): ComputedCssResult {
  const warnings: string[] = [];
  const rules: string[] = [];
  const declarationsByIndex = new Map<number, Decls>();
  const usedFontFamilies = new Set<string>();
  const usedAnimationNames = new Set<string>();
  const win = pairs[0]!.orig.ownerDocument.defaultView!;
  const computed = new Map<Element, CSSStyleDeclaration>();
  const getCs = (el: Element) => {
    let cs = computed.get(el);
    if (!cs) {
      cs = win.getComputedStyle(el);
      computed.set(el, cs);
    }
    return cs;
  };

  // Whole-page clones should reflow to whatever window they are opened in, not
  // keep the pixel width of the window they were captured in.
  const rootTag = pairs[0]!.orig.localName;
  const fluid = !settings.includeAllComputed && (rootTag === "body" || rootTag === "html");

  const limit = settings.limits.maxStyledNodes;
  if (pairs.length > limit)
    warnings.push(`Only the first ${limit} of ${pairs.length} elements received generated styles (maxStyledNodes).`);

  for (let i = 0; i < pairs.length && i < limit; i++) {
    const { orig, clone } = pairs[i]!;
    const tag = orig.localName;
    if (SKIP_STYLE_TAGS.has(tag)) continue;
    const isRoot = i === 0;
    const cs = getCs(orig);
    const parentEl = orig.parentElement;
    const parentCs = !isRoot && parentEl ? getCs(parentEl) : null;
    const isSvgChild = orig.namespaceURI === "http://www.w3.org/2000/svg" && tag !== "svg";

    const decls: Decls = [];
    if (cs.display === "none") {
      decls.push(["display", "none"]);
    } else {
      let props: string[];
      if (settings.includeAllComputed) {
        props = Array.from({ length: cs.length }, (_, k) => cs.item(k)).filter((p) => !p.startsWith("--"));
      } else props = isSvgChild ? SVG_CHILD_PROPERTIES : CURATED_PROPERTIES;
      const def = defaults.get(orig);
      const baseline = defaults.get(orig.ownerDocument.createElement("div"));
      const includeSize = settings.includeAllComputed || shouldIncludeSize(orig, cs, parentCs, isRoot);

      for (const p of props) {
        const v = cs.getPropertyValue(p);
        if (!v) continue;
        if (SIZE_PROPERTIES.has(p) && (isSvgChild || (!includeSize && !hasExplicitSize(orig, cs, p)))) continue;
        let include: boolean;
        if (settings.includeAllComputed) include = true;
        else if (isRoot) include = ROOT_TYPOGRAPHY.includes(p) || v !== def.get(p);
        else if (INHERITED_PROPERTIES.has(p)) {
          const uaSets = def.get(p) !== baseline.get(p);
          include = v !== parentCs?.getPropertyValue(p) || (uaSets && v !== def.get(p));
        } else include = v !== def.get(p);
        if (include) decls.push([p, v]);
      }

      if (isRoot && isTransparent(cs.backgroundColor) && cs.backgroundImage === "none") {
        // Snapshot the effective backdrop so light-on-dark content stays legible.
        let a = orig.parentElement;
        while (a) {
          const bg = getCs(a).backgroundColor;
          if (!isTransparent(bg)) {
            decls.push(["background-color", bg, `effective background inherited from ancestor <${a.localName}>`]);
            break;
          }
          a = a.parentElement;
        }
      }
    }

    if (fluid && cs.display !== "none") {
      makeFluid(decls, orig, cs, parentEl, parentCs, isRoot);
      // Inline pixel values set by sliders would win over the fluid rule.
      // Not when a recording put the clone in an earlier state than the page is in now.
      const inline = (clone as HTMLElement).style as CSSStyleDeclaration | undefined;
      const now = (orig as HTMLElement).style as CSSStyleDeclaration | undefined;
      for (const [p, v] of decls) if (v.includes("vw") && inline?.getPropertyValue(p) && inline.getPropertyValue(p) === now?.getPropertyValue(p)) inline.setProperty(p, v);
    }

    for (const f of cs.fontFamily.split(",")) usedFontFamilies.add(f.trim().replace(/^["']|["']$/g, "").toLowerCase());
    if (cs.animationName && cs.animationName !== "none")
      cs.animationName.split(",").forEach((n) => usedAnimationNames.add(n.trim()));

    // ::before / ::after
    const pseudoRules: string[] = [];
    if (!isSvgChild && cs.display !== "none") {
      for (const pseudo of ["::before", "::after"] as const) {
        const pcs = win.getComputedStyle(orig, pseudo);
        const content = pcs.getPropertyValue("content");
        if (!content || content === "none" || content === "normal") continue;
        const pdef = defaults.get(orig.ownerDocument.createElement("span"));
        const pdecls: Decls = [["content", content]];
        for (const p of PSEUDO_PROPERTIES) {
          if (p === "content") continue;
          const v = pcs.getPropertyValue(p);
          if (!v) continue;
          const differs = INHERITED_PROPERTIES.has(p) ? v !== cs.getPropertyValue(p) : v !== pdef.get(p);
          if (!differs) continue;
          if (SIZE_PROPERTIES.has(p) && v === "auto") continue;
          pdecls.push([p, v]);
        }
        if (fluid) makePseudoFluid(pdecls, orig, cs, pcs);
        if (pcs.animationName && pcs.animationName !== "none")
          pcs.animationName.split(",").forEach((n) => usedAnimationNames.add(n.trim()));
        pseudoRules.push(renderRule(`${registry.selectorFor(i)}${pseudo}`, compress(pdecls)));
      }
    }

    if (isRoot && Object.keys(customProperties).length) {
      const custom: Decls = Object.entries(customProperties).map(([k, v]) => [k, v]);
      decls.unshift(...custom);
    }
    if (decls.length) {
      const compressed = compress(decls);
      declarationsByIndex.set(i, compressed);
      rules.push(renderRule(registry.selectorFor(i), compressed));
    }
    rules.push(...pseudoRules);
  }

  return { rules, declarationsByIndex, usedFontFamilies, usedAnimationNames, warnings };
}

const px = (v: string | undefined) => parseFloat(v ?? "") || 0;

/**
 * Keep a whole-page clone scrollable. On the live page <html> may own the
 * scrolling while <body> is `overflow: hidden`, or a popup may have locked the
 * page when it was cloned. The clone has neither that <html> nor the script
 * that unlocks it, so the lock is lifted on the body and the export's <html>
 * scrolls. Inline and !important: copied site rules must not lock it again.
 * Returns the horizontal overflow the page viewport had.
 */
export function unlockPageScroll(body: Element, clone: Element): "hidden" | "auto" {
  const win = body.ownerDocument.defaultView!;
  const cs = win.getComputedStyle(body);
  const clips = (v: string) => v === "hidden" || v === "clip";
  const style = (clone as HTMLElement).style;
  const set = (p: string, v: string) => style.setProperty(p, v, "important");
  set("overflow", "visible");
  set("height", "auto");
  set("max-height", "none");
  if (cs.position === "fixed" || cs.position === "absolute") {
    // Scroll locks pin the body at minus the scroll offset.
    set("position", "relative");
    set("inset", "auto");
    set("width", "auto");
  }
  return clips(cs.overflowX) || clips(win.getComputedStyle(body.ownerDocument.documentElement).overflowX) ? "hidden" : "auto";
}

/**
 * Rewrite fixed widths that only reflect the capture-time viewport:
 * - the page root drops its pixel width/height so it fills the window;
 * - an element that exactly fills its parent's content box becomes 100%
 *   (or 100% minus its own padding/border for content-box sizing);
 * - a centred block (equal margins filling the parent) gets auto margins;
 * - absolute/fixed layers spanning their containing block become 100%, and
 *   left/right offsets at its middle or far edge become 50%/100%.
 */
export function makeFluid(
  decls: Decls,
  el: Element,
  cs: CSSStyleDeclaration,
  parent: Element | null,
  parentCs: CSSStyleDeclaration | null,
  isRoot: boolean,
): void {
  const at = (p: string) => decls.findIndex(([k]) => k === p);
  const drop = (p: string) => {
    const k = at(p);
    if (k >= 0) decls.splice(k, 1);
  };
  if (isRoot) {
    drop("width");
    drop("height");
    return;
  }
  if (!isHtml(el)) return;
  fluidGridColumns(decls, el, cs);
  fluidViewportMultiples(decls, el.ownerDocument.documentElement.clientWidth);
  if (typeof el.computedStyleMap === "function") {
    restoreSpecified(decls, el, cs);
    return;
  }
  // No access to pre-layout values: infer them from the measured geometry.
  const containing =
    cs.position === "fixed"
      ? el.ownerDocument.documentElement.clientWidth
      : cs.position === "absolute" && isHtml(el.offsetParent)
        ? el.offsetParent.clientWidth
        : 0;
  if (containing > 0) {
    // Offsets pinned at the middle or far edge of the containing block.
    for (const side of ["left", "right"]) {
      const k = at(side);
      if (k < 0 || !/^-?[\d.]+px$/.test(decls[k]![1])) continue;
      const v = px(decls[k]![1]);
      if (v > 1 && Math.abs(v - containing / 2) <= 1) decls[k] = [side, "50%"];
      else if (v > 1 && Math.abs(v - containing) <= 1) decls[k] = [side, "100%"];
    }
  }
  const w = at("width");
  if (w < 0 || !parent || !parentCs || !isHtml(parent)) return;
  const ml = px(cs.marginLeft);
  const mr = px(cs.marginRight);
  const extra =
    cs.boxSizing === "border-box"
      ? 0
      : px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
  const full = extra ? `calc(100% - ${Math.round(extra * 100) / 100}px)` : "100%";
  if (cs.position === "absolute" || cs.position === "fixed") {
    // Percentages resolve against the containing block: the viewport for
    // fixed, the offset parent's padding box for absolute.
    if (containing > 0 && ml + mr <= 1 && Math.abs(el.offsetWidth - containing) <= 1) decls[w] = ["width", full];
    return;
  }
  const inner =
    parent.clientWidth - px(parentCs.paddingLeft) - px(parentCs.paddingRight);
  if (inner <= 0) return;
  if (ml > 1 && Math.abs(ml - mr) <= 1 && Math.abs(el.offsetWidth + ml + mr - inner) <= 1) {
    // Centred with auto margins: keep it centred in any window width.
    for (const p of ["margin-left", "margin-right"]) {
      const k = at(p);
      if (k >= 0) decls[k] = [p, "auto"];
    }
    return;
  }
  if (ml + mr > 1 || Math.abs(el.offsetWidth - inner) > 1) return;
  decls[w] = ["width", full];
}

/**
 * Put back the values the site specified where layout replaced them with
 * pixels: `auto` margins and sizes, and percentages.
 */
function restoreSpecified(decls: Decls, el: HTMLElement, cs: CSSStyleDeclaration): void {
  const at = (p: string) => decls.findIndex(([k]) => k === p);
  const set = (p: string, v: string) => {
    const k = at(p);
    if (k >= 0) decls[k] = [p, v];
    else decls.push([p, v]);
  };
  // Written out as `auto` rather than removed, so no copied source rule applies instead.
  const auto = (p: string) => {
    const k = at(p);
    if (k >= 0) decls[k] = [p, "auto"];
  };
  const outOfFlow = cs.position === "absolute" || cs.position === "fixed";
  const replaced = REPLACED_TAGS.has(el.localName);

  for (const p of ["margin-left", "margin-right"]) {
    const v = specified(el, p);
    // Also when it resolved to 0: in a wider window it would not.
    if (v === "auto" ? !cs.display.startsWith("inline") : v?.includes("%")) set(p, v!);
  }
  if (cs.position !== "static")
    for (const p of ["left", "right", "top", "bottom"]) {
      const v = specified(el, p);
      if (v === "auto") auto(p);
      else if (v?.includes("%") && (outOfFlow || p === "left" || p === "right")) set(p, v);
    }

  const width = specified(el, "width");
  const height = specified(el, "height");
  if (width?.includes("%")) {
    set("width", width);
    // Keep the image's proportions as its width follows the window.
    if (isTag(el, "img") && height === "auto" && el.naturalWidth > 0) set("height", "auto");
  } else if (width === "auto" && !replaced) auto("width");
  if (!replaced && height === "auto") auto("height");
  else if (outOfFlow && height?.includes("%")) set("height", height);
}

/**
 * Script-driven sliders size slides and offsets in whole viewport widths
 * (1440px, 10080px, translateX(-4320px)). Express those in vw.
 */
export function fluidViewportMultiples(decls: Decls, viewport: number): void {
  if (viewport <= 0) return;
  const multiple = (v: number): number | null => {
    const n = Math.round(v / viewport);
    return n !== 0 && Math.abs(v - n * viewport) <= 1 ? n : null;
  };
  decls.forEach(([p, v], i) => {
    if (p === "width" && /^[\d.]+px$/.test(v)) {
      const n = multiple(px(v));
      if (n) decls[i] = [p, `${n * 100}vw`];
    } else if (p === "transform") {
      const m = v.match(/^matrix\(1, 0, 0, 1, (-?[\d.]+), (-?[\d.]+)\)$/);
      const n = m && multiple(parseFloat(m[1]!));
      if (n) decls[i] = [p, `translate(${n * 100}vw, ${m[2]}px)`];
    }
  });
}

/** Overlay pseudo-elements covering their element keep covering it. */
function makePseudoFluid(decls: Decls, el: Element, cs: CSSStyleDeclaration, pcs: CSSStyleDeclaration): void {
  if (pcs.position !== "absolute" || cs.position === "static" || pcs.boxSizing !== "border-box" && px(pcs.paddingLeft) + px(pcs.paddingRight) > 0) return;
  const cover = (size: "width" | "height", a: string, b: string, box: number) => {
    const k = decls.findIndex(([p]) => p === size);
    if (k >= 0 && box > 0 && Math.abs(px(a)) <= 1 && Math.abs(px(b)) <= 1 && Math.abs(px(decls[k]![1]) - box) <= 1) decls[k] = [size, "100%"];
  };
  cover("width", pcs.left, pcs.right, el.clientWidth);
  cover("height", pcs.top, pcs.bottom, el.clientHeight);
}

/**
 * Computed grid tracks are resolved to px. When they (plus gaps) fill the
 * grid's content box they came from flexible sizing, so restore that as
 * proportional fr tracks: `700px 700px` → `minmax(0, 700fr) minmax(0, 700fr)`.
 */
function fluidGridColumns(decls: Decls, el: HTMLElement, cs: CSSStyleDeclaration): void {
  const k = decls.findIndex(([p]) => p === "grid-template-columns");
  if (k < 0 || !cs.display.includes("grid")) return;
  const value = decls[k]![1];
  const parts = value.match(/\[[^\]]*\]|\S+/g) ?? [];
  const tracks = parts.filter((t) => !t.startsWith("["));
  if (!tracks.length || !tracks.every((t) => /^[\d.]+px$/.test(t))) return;
  const sizes = tracks.map(px);
  const gap = cs.columnGap === "normal" ? 0 : px(cs.columnGap);
  const inner = el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  const used = sizes.reduce((a, b) => a + b, 0) + gap * (sizes.length - 1);
  if (inner <= 0 || Math.abs(used - inner) > sizes.length) return;
  let i = 0;
  const out = parts.map((t) => (t.startsWith("[") ? t : `minmax(0, ${Math.round(sizes[i++]! * 100) / 100}fr)`));
  decls[k] = ["grid-template-columns", out.join(" ")];
}

// ---------------------------------------------------------------------------
// Source rules (CSSOM)
// ---------------------------------------------------------------------------

/** Remove state pseudo-classes and pseudo-elements so a selector can be matched. */
export function stripStatePseudos(selector: string): { stripped: string; states: string[] } {
  const states: string[] = [];
  // Replace a removed pseudo with "*" when it was the whole compound (".a > :hover").
  const remove = (sel: string, re: RegExp, onMatch?: (name: string) => void) =>
    sel.replace(re, (m: string, name: string, offset: number, str: string) => {
      onMatch?.(name);
      const before = str[offset - 1];
      const after = str[offset + m.length];
      const boundaryBefore = offset === 0 || /[\s>+~(,]/.test(before ?? "");
      const boundaryAfter = after === undefined || /[\s>+~),:]/.test(after);
      return boundaryBefore && boundaryAfter ? "*" : "";
    });
  let s = remove(selector, STATE_PSEUDO_RE, (n) => states.push(n));
  s = remove(s, PSEUDO_ELEMENT_RE).replace(/\*{2,}/g, "*").trim();
  return { stripped: s || "*", states };
}

/** Split a selector list on top-level commas. */
export function splitSelectorList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Return the last compound selector (after the last top-level combinator). */
export function lastCompound(selector: string): string {
  let depth = 0;
  let lastIdx = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0 && /[\s>+~]/.test(ch)) lastIdx = i + 1;
  }
  return selector.slice(lastIdx);
}

interface RuleTypes {
  CSSStyleRule: CSSStyleRule;
  CSSKeyframesRule: CSSKeyframesRule;
  CSSFontFaceRule: CSSFontFaceRule;
  CSSImportRule: CSSImportRule;
}

/** CSSOM rule type check that also works for a frame's rules, which have their own constructors. */
function is<K extends keyof RuleTypes>(rule: CSSRule, type: K): rule is RuleTypes[K] {
  return Object.prototype.toString.call(rule) === `[object ${type}]`;
}

/**
 * The page's stylesheets in full: every rule, in order, with its at-rule
 * context (layers, media, @property…). Used when recorded animation changes
 * classes, variables or attributes, which only the site's own rules respond
 * to. Null when a stylesheet cannot be read. @font-face is exported separately.
 */
export function collectPageCss(doc: Document, remoteSheets: RemoteSheets = new Map()): string[] | null {
  const out: string[] = [];
  const add = (sheet: CSSStyleSheet, base: string, wrap: string[]): boolean => {
    if (sheet.disabled) return true;
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      const remote = remoteSheets.get(sheet.href ?? base);
      if (!remote) return false;
      list = remote.cssRules;
    }
    const media = sheet.media?.mediaText;
    const context = media ? [...wrap, `@media ${media}`] : wrap;
    let block: string[] = [];
    const flush = () => {
      if (block.length) out.push(context.reduceRight((body, at) => `${at} {\n${body}\n}`, block.join("\n")));
      block = [];
    };
    for (const rule of Array.from(list)) {
      if (is(rule, "CSSFontFaceRule")) continue;
      if (is(rule, "CSSImportRule")) {
        flush();
        const layer = (rule as CSSImportRule & { layerName?: string | null }).layerName;
        const href = new URL(rule.href, base).href;
        if (rule.styleSheet && !add(rule.styleSheet, href, layer == null ? context : [...context, `@layer ${layer}`.trim()])) return false;
      } else block.push(absolutizeCssUrls(rule.cssText, base));
    }
    flush();
    return true;
  };
  for (const sheet of [...Array.from(doc.styleSheets), ...(doc.adoptedStyleSheets ?? [])]) {
    const owner = sheet.ownerNode as Element | null;
    out.push(`/* source: ${escapeComment(sheetLabel(sheet))} */`);
    if (owner?.hasAttribute?.("data-wec-owned")) continue;
    if (!add(sheet, sheet.href ?? doc.baseURI, [])) return null;
  }
  return out;
}

export interface SourceCollection {
  rules: SourceRule[];
  keyframes: Map<string, string>;
  fontFaces: { family: string; cssText: string }[];
  inaccessible: string[];
  warnings: string[];
}

function sheetLabel(sheet: CSSStyleSheet): string {
  if (sheet.href) return sheet.href;
  const owner = sheet.ownerNode as Element | null;
  if (owner) return `inline <${owner.localName}>`;
  return "constructed stylesheet";
}

/**
 * Walk accessible stylesheets and collect rules that match any of the given
 * elements (state pseudo-classes and pseudo-elements are ignored for matching).
 */
export function collectSourceRules(
  doc: Document,
  selected: Element,
  ancestors: Element[],
  maxRules: number,
  remoteSheets: RemoteSheets = new Map(),
): SourceCollection {
  const rules: SourceRule[] = [];
  const keyframes = new Map<string, string>();
  const fontFaces: { family: string; cssText: string }[] = [];
  const inaccessible: string[] = [];
  const warnings: string[] = [];
  let scanned = 0;
  let truncated = false;

  const matches = (sel: string): boolean => {
    try {
      if (selected.matches(sel) || selected.querySelector(sel)) return true;
      return ancestors.some((a) => a.matches(sel));
    } catch {
      return false;
    }
  };

  let pageText: string | null = null;
  const walkRemote = (href: string, context: string[]) => {
    const remote = remoteSheets.get(href);
    if (remote) walk(remote.cssRules, context, href, href, true);
    else inaccessible.push(href);
  };

  const walk = (list: CSSRuleList, context: string[], label: string, base: string, remote = false) => {
    for (const rule of Array.from(list)) {
      if (++scanned > maxRules) {
        truncated = true;
        return;
      }
      if (is(rule, "CSSStyleRule")) {
        const parts = splitSelectorList(rule.selectorText);
        const states = new Set<string>();
        let hit = false;
        for (const part of parts) {
          const { stripped, states: st } = stripStatePseudos(part);
          if (matches(stripped)) {
            hit = true;
            st.forEach((x) => states.add(x));
          }
        }
        if (hit)
          rules.push({
            selector: rule.selectorText,
            cssText: absolutizeCssUrls(rule.cssText, base),
            context: [...context],
            stylesheet: label,
            statePseudo: [...states],
          });
      } else if (is(rule, "CSSKeyframesRule")) {
        keyframes.set(rule.name, absolutizeCssUrls(rule.cssText, base));
      } else if (is(rule, "CSSFontFaceRule")) {
        const family = rule.style.getPropertyValue("font-family").replace(/^["']|["']$/g, "").trim().toLowerCase();
        // Hosted font CSS lists every script's subset; keep those this content uses.
        const range = remote ? rule.style.getPropertyValue("unicode-range") : "";
        if (range && !rangeCoversText(range, (pageText ??= selected.textContent ?? ""))) continue;
        fontFaces.push({ family, cssText: absolutizeCssUrls(rule.cssText, base) });
      } else if (is(rule, "CSSImportRule")) {
        try {
          if (rule.styleSheet) walk(rule.styleSheet.cssRules, context, rule.styleSheet.href ?? label, rule.styleSheet.href ?? base);
        } catch {
          walkRemote(new URL(rule.href, base).href, context);
        }
      } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
        const text = rule.cssText;
        const prelude = text.slice(0, text.indexOf("{")).trim();
        walk((rule as CSSGroupingRule).cssRules, [...context, prelude], label, base, remote);
      }
      if (truncated) return;
    }
  };

  const sheets: CSSStyleSheet[] = [...Array.from(doc.styleSheets), ...(doc.adoptedStyleSheets ?? [])];
  for (const sheet of sheets) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      if (!sheet.disabled) walkRemote(sheet.href ?? sheetLabel(sheet), []);
      continue;
    }
    if (sheet.disabled) continue;
    walk(list, [], sheetLabel(sheet), sheet.href ?? doc.baseURI);
    if (truncated) break;
  }
  if (truncated) warnings.push(`Stylesheet scan stopped after ${maxRules} rules (maxRulesScanned); source CSS may be incomplete.`);
  if (inaccessible.length)
    warnings.push(
      `${inaccessible.length} stylesheet(s) could not be read (cross-origin or blocked). Their rules are reflected only in computed CSS.`,
    );
  return { rules, keyframes, fontFaces, inaccessible, warnings };
}

/** Render source rules as CSS blocks, grouping consecutive rules by stylesheet + context. */
export function renderSourceCss(rules: SourceRule[]): string[] {
  const blocks: string[] = [];
  let i = 0;
  while (i < rules.length) {
    const head = rules[i]!;
    const key = `${head.stylesheet}\u0000${head.context.join("\u0000")}`;
    const group: SourceRule[] = [];
    while (i < rules.length && `${rules[i]!.stylesheet}\u0000${rules[i]!.context.join("\u0000")}` === key) group.push(rules[i++]!);
    let body = group.map((r) => r.cssText).join("\n");
    for (let c = head.context.length - 1; c >= 0; c--) {
      body = `${head.context[c]} {\n${body
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n")}\n}`;
    }
    blocks.push(`/* source: ${escapeComment(head.stylesheet)} */\n${body}`);
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Custom properties, keyframes, fonts, interaction states
// ---------------------------------------------------------------------------

export function collectCustomProperties(selected: Element, cssTexts: string[]): Record<string, string> {
  const names = new Set<string>();
  const scan = (t: string) => {
    for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) names.add(m[1]!);
  };
  cssTexts.forEach(scan);
  selected.querySelectorAll("[style]").forEach((el) => scan(el.getAttribute("style") ?? ""));
  scan(selected.getAttribute("style") ?? "");
  const cs = selected.ownerDocument.defaultView!.getComputedStyle(selected);
  const out: Record<string, string> = {};
  // Resolve transitively (values may reference other custom properties).
  const queue = [...names];
  while (queue.length) {
    const n = queue.shift()!;
    if (n in out) continue;
    const v = cs.getPropertyValue(n).trim();
    if (!v) continue;
    out[n] = v;
    for (const m of v.matchAll(/var\(\s*(--[\w-]+)/g)) if (!(m[1]! in out)) queue.push(m[1]!);
  }
  return out;
}

export function selectKeyframes(all: Map<string, string>, usedNames: Set<string>, sourceRules: SourceRule[]): Map<string, string> {
  const out = new Map<string, string>();
  const sourceText = sourceRules.map((r) => r.cssText).join("\n");
  for (const [name, text] of all) {
    const re = new RegExp(`(^|[\\s,:])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s,;])`);
    if (usedNames.has(name) || re.test(sourceText)) out.set(name, text);
  }
  return out;
}

export function selectFontFaces(all: { family: string; cssText: string }[], used: Set<string>): string[] {
  return all.filter((f) => used.has(f.family)).map((f) => f.cssText);
}

/**
 * Map stylesheet rules with interaction pseudo-classes onto generated classes,
 * when the pseudo-class applies to the matched element itself.
 */
export function generateInteractionCss(
  sourceRules: SourceRule[],
  pairs: NodePair[],
  registry: ClassRegistry,
  states: InteractionState[],
): string {
  const wanted = new Set<string>();
  for (const s of states) {
    if (s === "hover") wanted.add("hover");
    if (s === "focus") ["focus", "focus-visible", "focus-within"].forEach((x) => wanted.add(x));
    if (s === "active") wanted.add("active");
  }
  if (!wanted.size) return "";
  const out: string[] = [];
  for (const rule of sourceRules) {
    if (!rule.statePseudo.some((s) => wanted.has(s))) continue;
    const body = rule.cssText.slice(rule.cssText.indexOf("{"));
    for (const part of splitSelectorList(rule.selector)) {
      const last = lastCompound(part);
      const stateMatches = [...last.matchAll(STATE_PSEUDO_RE)].map((m) => m[1]!).filter((s) => wanted.has(s));
      if (!stateMatches.length) continue;
      // Scrollbar, placeholder and similar parts: the rule styles that part, not the element.
      if (/::(?!before\b|after\b)[-\w]+/.test(last)) continue;
      const pseudoEl = /::?(before|after)\b/.exec(last)?.[0].replace(/^:(?!:)/, "::") ?? "";
      const { stripped } = stripStatePseudos(part);
      const selectors: string[] = [];
      pairs.forEach((p, i) => {
        try {
          if (p.orig.matches(stripped))
            selectors.push(`${registry.selectorFor(i)}${stateMatches.map((s) => `:${s}`).join("")}${pseudoEl}`);
        } catch {
          /* invalid selector in this engine */
        }
      });
      if (!selectors.length) continue;
      let text = `${selectors.join(",\n")} ${body}`;
      for (let c = rule.context.length - 1; c >= 0; c--) text = `${rule.context[c]} {\n${text}\n}`;
      out.push(`/* from ${escapeComment(rule.selector)} (${escapeComment(rule.stylesheet)}) */\n${text}`);
    }
  }
  return out.join("\n\n");
}

// ---------------------------------------------------------------------------
// Tailwind suggestions (best effort; not exact equivalence)
// ---------------------------------------------------------------------------

const arb = (v: string) => v.replace(/\s+/g, "_");

export function tailwindSuggestions(decls: Decls): string[] {
  const out: string[] = [];
  for (const [p, v] of decls) {
    switch (p) {
      case "display":
        out.push({ flex: "flex", grid: "grid", block: "block", "inline-block": "inline-block", inline: "inline", none: "hidden", "inline-flex": "inline-flex" }[v] ?? `[display:${arb(v)}]`);
        break;
      case "position":
        if (v !== "static") out.push(v);
        break;
      case "flex-direction":
        out.push({ column: "flex-col", row: "flex-row", "column-reverse": "flex-col-reverse", "row-reverse": "flex-row-reverse" }[v] ?? "");
        break;
      case "justify-content":
        out.push(`justify-${{ "space-between": "between", "space-around": "around", "space-evenly": "evenly", "flex-start": "start", "flex-end": "end" }[v] ?? v}`);
        break;
      case "align-items":
        out.push(`items-${{ "flex-start": "start", "flex-end": "end" }[v] ?? v}`);
        break;
      case "text-align":
        out.push(`text-${v}`);
        break;
      case "font-weight":
        out.push({ "100": "font-thin", "200": "font-extralight", "300": "font-light", "400": "font-normal", "500": "font-medium", "600": "font-semibold", "700": "font-bold", "800": "font-extrabold", "900": "font-black" }[v] ?? `font-[${v}]`);
        break;
      case "font-size": out.push(`text-[${v}]`); break;
      case "line-height": out.push(`leading-[${arb(v)}]`); break;
      case "letter-spacing": out.push(`tracking-[${v}]`); break;
      case "color": out.push(`text-[${arb(v)}]`); break;
      case "background-color": out.push(`bg-[${arb(v)}]`); break;
      case "padding": out.push(`p-[${arb(v)}]`); break;
      case "margin": out.push(`m-[${arb(v)}]`); break;
      case "border-radius": out.push(`rounded-[${arb(v)}]`); break;
      case "width": out.push(`w-[${v}]`); break;
      case "height": out.push(`h-[${v}]`); break;
      case "row-gap": out.push(`gap-y-[${v}]`); break;
      case "column-gap": out.push(`gap-x-[${v}]`); break;
      case "opacity": out.push(`opacity-[${v}]`); break;
      case "overflow-x": case "overflow-y": if (v !== "visible") out.push(`${p.replace("overflow-", "overflow-")}-${v}`); break;
    }
  }
  return [...new Set(out.filter(Boolean))];
}
