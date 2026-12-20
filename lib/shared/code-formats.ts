// Alternative code views for a capture: SCSS, JSX, Tailwind hint and DESIGN.md.
// All derive from captured/generated data; none claim to be original source.
import type { ElementCapture } from "./types";
import { escapeHtml } from "./sanitization";

/** "0 16px" style shorthand for a top/right/bottom/left box. */
export function boxShorthand(v: [string, string, string, string]): string {
  const [t, r, b, l] = v.map((x) => (x === "0px" ? "0" : x)) as [string, string, string, string];
  if (t === b && r === l) return t === r ? t : `${t} ${r}`;
  return `${t} ${r} ${b} ${l}`;
}

// ---------------------------------------------------------------------------
// SCSS: nesting of the generated rules under the root class (lossless).
// ---------------------------------------------------------------------------

export function toScss(capture: ElementCapture): string {
  const root = `.${capture.rootClass}`;
  const css = capture.styles.computedCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const rootDecls: string[] = [];
  const nested: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1]!.trim();
    const body = m[2]!
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (selector === root) rootDecls.push(...body);
    else if (selector.startsWith(`${root} `)) nested.push(`${selector.slice(root.length + 1)} {\n${body.map((l) => `    ${l}`).join("\n")}\n  }`);
    else if (selector.startsWith(root)) nested.push(`&${selector.slice(root.length)} {\n${body.map((l) => `    ${l}`).join("\n")}\n  }`);
    else nested.push(`${selector} {\n${body.map((l) => `    ${l}`).join("\n")}\n  }`);
  }
  let out = `// Generated reconstruction: computed CSS nested under the root class.\n${root} {\n${rootDecls.map((l) => `  ${l}`).join("\n")}${
    nested.length ? `\n\n  ${nested.join("\n\n  ")}` : ""
  }\n}\n`;
  if (capture.styles.interactionCss) out += `\n// Interaction states\n${capture.styles.interactionCss}\n`;
  return out;
}

// ---------------------------------------------------------------------------
// JSX
// ---------------------------------------------------------------------------

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const ATTR_MAP: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  maxlength: "maxLength",
  minlength: "minLength",
  colspan: "colSpan",
  rowspan: "rowSpan",
  srcset: "srcSet",
  crossorigin: "crossOrigin",
  autoplay: "autoPlay",
  playsinline: "playsInline",
  contenteditable: "contentEditable",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  enctype: "encType",
  referrerpolicy: "referrerPolicy",
  fetchpriority: "fetchPriority",
  "xlink:href": "xlinkHref",
  "xml:space": "xmlSpace",
  "accept-charset": "acceptCharset",
  "http-equiv": "httpEquiv",
};
const BOOLEAN = new Set(["hidden", "disabled", "checked", "selected", "muted", "playsinline", "autoplay", "loop", "controls", "required", "readonly", "multiple", "open", "defer", "async", "novalidate", "inert", "allowfullscreen"]);

const camel = (s: string) => s.replace(/[-:]([a-z])/g, (_m, c: string) => c.toUpperCase());

function styleObject(style: string): string {
  const entries = style
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const i = d.indexOf(":");
      const prop = d.slice(0, i).trim();
      const value = d.slice(i + 1).trim();
      const key = prop.startsWith("--") ? JSON.stringify(prop) : camel(prop.replace(/^-ms-/, "ms-"));
      return `${key}: ${JSON.stringify(value)}`;
    });
  return `{{ ${entries.join(", ")} }}`;
}

function jsxAttr(name: string, value: string): string {
  const lower = name.toLowerCase();
  if (lower === "style") return `style=${styleObject(value)}`;
  let key = ATTR_MAP[lower] ?? name;
  if (!ATTR_MAP[lower] && !/^(data|aria)-/.test(lower) && /[-:]/.test(name)) key = camel(name);
  if (BOOLEAN.has(lower) && (value === "" || value === lower)) return key;
  return `${key}="${escapeHtml(value).replace(/&#39;/g, "'")}"`;
}

function jsxText(text: string): string {
  return text.replace(/[{}<>&]/g, (c) => ({ "{": "{'{'}", "}": "{'}'}", "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
}

function nodeToJsx(node: Node, depth: number): string {
  const pad = "  ".repeat(depth);
  if (node.nodeType === Node.TEXT_NODE) {
    const t = (node.textContent ?? "").replace(/\s+/g, " ");
    return t.trim() ? `${pad}${jsxText(t.trim())}` : "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.localName;
  if (tag === "template") return `${pad}{/* shadow DOM / template content omitted */}`;
  const attrs = Array.from(el.attributes).map((a) => jsxAttr(a.name, a.value));
  const open = `<${tag}${attrs.length ? ` ${attrs.join(" ")}` : ""}`;
  const children = Array.from(el.childNodes)
    .map((c) => nodeToJsx(c, depth + 1))
    .filter(Boolean);
  if (VOID.has(tag) || !children.length) return `${pad}${open} />`;
  return `${pad}${open}>\n${children.join("\n")}\n${pad}</${tag}>`;
}

/** Convert captured HTML to a JSX component (parsed inertly; nothing executes). */
export function htmlToJsx(html: string, componentName = "CapturedElement"): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const roots = Array.from(doc.body.childNodes)
    .map((n) => nodeToJsx(n, 3))
    .filter(Boolean);
  const body = roots.length === 1 ? roots[0] : `      <>\n${roots.join("\n")}\n      </>`;
  return `// Generated JSX from captured HTML (not the site's original component).\n// Pair it with the generated CSS (styles.css).\nexport function ${componentName}() {\n  return (\n${body}\n  );\n}\n`;
}

/** Tailwind hint for the root element (best effort). */
export function tailwindMarkup(capture: ElementCapture): string {
  const s = capture.styles.tailwindSuggestions;
  if (!s.length) return "/* No Tailwind suggestions for this element. */";
  return `<!-- Best-effort Tailwind utilities for the root element; not an exact equivalent. -->\n<${capture.element.tagName} class="${s.join(" ")}">\n  …\n</${capture.element.tagName}>`;
}

// ---------------------------------------------------------------------------
// DESIGN.md
// ---------------------------------------------------------------------------

function tally(values: string[], limit = 12): [string, number][] {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

function declValues(css: string, prop: RegExp): string[] {
  return [...css.matchAll(new RegExp(`(?:^|[\\s;{])(?:${prop.source}):\\s*([^;]+);`, "gm"))].map((m) => m[1]!.trim());
}

export function designMd(capture: ElementCapture): string {
  const s = capture.element.summary;
  const css = capture.styles.computedCss;
  const colors = tally([...css.matchAll(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]).filter((c) => !/,\s*0\)$/.test(c)), 16);
  const fonts = tally(declValues(css, /font-family/), 6);
  const sizes = tally(declValues(css, /font-size/), 10);
  const weights = tally(declValues(css, /font-weight/), 6);
  const spacing = tally(declValues(css, /padding|margin|row-gap|column-gap|gap/).flatMap((v) => v.split(/\s+/)).filter((v) => v !== "0px" && /px$/.test(v)), 12);
  const radii = tally(declValues(css, /border-radius/), 8);
  const shadows = tally(declValues(css, /box-shadow/), 6);
  const list = (rows: [string, number][]) => (rows.length ? rows.map(([v, n]) => `- \`${v}\` (${n}×)`).join("\n") : "- (none)");
  const tokens = Object.entries(capture.styles.customProperties);
  const motion = capture.animations.filter((a) => a.source !== "css-transition").slice(0, 10);
  return `# Design notes — ${s.label}

Source: ${capture.pageUrl}
Captured: ${capture.capturedAt} · ${s.width} × ${s.height}px · ${capture.element.nodeCount} elements

> Derived from computed styles (a reconstruction, not the site's design system).

## Root element

| Property | Value |
| --- | --- |
| Font | ${s.fontName} (${s.fontWeight}${s.fontWeightName ? ` ${s.fontWeightName}` : ""}) |
| Size / line height | ${s.fontSize} / ${s.lineHeight} |
| Letter spacing | ${s.letterSpacing} |
| Color | ${s.color} |
| Background | ${s.backgroundColor}${s.backgroundImage !== "none" ? " + image" : ""} |
| Margin | ${boxShorthand(s.margin)} |
| Padding | ${boxShorthand(s.padding)} |
| Radius | ${s.borderRadius} |
| Display / position | ${s.display} / ${s.position} (z-index ${s.zIndex}) |

## Colors
${list(colors)}

## Typography
Families:
${list(fonts)}

Sizes:
${list(sizes)}

Weights:
${list(weights)}

## Spacing
${list(spacing)}

## Radii
${list(radii)}

## Shadows
${list(shadows)}

## Tokens (custom properties)
${tokens.length ? tokens.map(([k, v]) => `- \`${k}: ${v}\``).join("\n") : "- (none discovered)"}

## Motion
${motion.length ? motion.map((a) => `- ${a.source} \`${a.name ?? "?"}\` ${a.duration ?? "?"}ms${a.easing ? ` ${a.easing}` : ""}`).join("\n") : "- (no keyframe animations)"}
`;
}
