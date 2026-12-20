// "AI prompt": a self-contained brief that asks an AI coding assistant to
// rebuild the selected element. Everything in it comes from the capture
// (computed styles, accessible stylesheet rules, sanitized markup); nothing
// is fetched and no page credentials are involved.
import type { ElementCapture } from "./types";
import { boxShorthand } from "./code-formats";
import { generatedCss } from "./export-format";

/** Longest code block we embed; bigger blocks are cut with a note. */
const MAX_BLOCK = 60_000;

type Row = [string, string];

// ---------------------------------------------------------------------------
// Roles and accessibility
// ---------------------------------------------------------------------------

const IMPLICIT_ROLES: Record<string, string> = {
  article: "article", aside: "complementary", button: "button", dialog: "dialog", footer: "contentinfo",
  form: "form", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
  header: "banner", hr: "separator", img: "img", li: "listitem", main: "main", menu: "list", nav: "navigation",
  ol: "list", option: "option", progress: "progressbar", select: "combobox", table: "table", tbody: "rowgroup",
  td: "cell", textarea: "textbox", th: "columnheader", thead: "rowgroup", tr: "row", ul: "list",
};

const INPUT_ROLES: Record<string, string> = {
  button: "button", checkbox: "checkbox", email: "textbox", image: "button", number: "spinbutton", radio: "radio",
  range: "slider", reset: "button", search: "searchbox", submit: "button", tel: "textbox", text: "textbox", url: "textbox",
};

const INTERACTIVE_ROLES = new Set(["button", "link", "checkbox", "radio", "tab", "menuitem", "switch", "option", "combobox", "textbox", "searchbox", "slider", "spinbutton"]);

/** ARIA role of the captured element and whether it was set explicitly. */
export function elementRole(tag: string, attrs: Record<string, string>): { role: string; explicit: boolean } {
  const explicit = attrs.role?.trim().split(/\s+/)[0];
  if (explicit) return { role: explicit, explicit: true };
  if (tag === "a" || tag === "area") return { role: "href" in attrs ? "link" : "generic", explicit: false };
  if (tag === "input") return { role: INPUT_ROLES[(attrs.type ?? "text").toLowerCase()] ?? "textbox", explicit: false };
  if (tag === "section") return { role: attrs["aria-label"] || attrs["aria-labelledby"] ? "region" : "generic", explicit: false };
  return { role: IMPLICIT_ROLES[tag] ?? "generic", explicit: false };
}

type Rgba = [number, number, number, number];

function parseColor(v: string | undefined): Rgba | null {
  if (!v) return null;
  const m = v.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [+m[1]!, +m[2]!, +m[3]!, a];
  }
  const h = v.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!h) return null;
  const hex = h[1]!.length === 3 ? [...h[1]!].map((c) => c + c).join("") : h[1]!;
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of `fg` drawn over an opaque `bg`. */
export function contrastRatio(fg: string, bg: string): number | null {
  const f = parseColor(fg);
  const b = parseColor(bg);
  if (!f || !b) return null;
  const a = f[3];
  const over: Rgba = [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1];
  const [l1, l2] = [luminance(over), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

function accessibleName(root: Element): string {
  const own = root.getAttribute("aria-label") || root.getAttribute("aria-labelledby") || root.getAttribute("title");
  if (own?.trim()) return own.trim();
  const text = root.textContent?.replace(/\s+/g, " ").trim();
  if (text) return text;
  const alt = [...root.querySelectorAll("img[alt], [aria-label]")]
    .map((e) => e.getAttribute("alt") || e.getAttribute("aria-label"))
    .find((v) => v?.trim());
  return alt?.trim() ?? "";
}

function parseRoot(html: string): Element | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  return doc.body.firstElementChild;
}

function accessibility(capture: ElementCapture, role: string, bg: string): { notes: string[]; issues: string[] } {
  const e = capture.element;
  const s = e.summary;
  const attrs = e.attributes;
  const notes: string[] = [];
  const issues: string[] = [];

  const opaqueBg = parseColor(bg);
  const backdrop = opaqueBg && opaqueBg[3] >= 1 ? bg : "rgb(255, 255, 255)";
  const ratio = contrastRatio(s.color, backdrop);
  if (ratio !== null) {
    const size = parseFloat(s.fontSize) || 16;
    const large = size >= 24 || (size >= 18.66 && (parseInt(s.fontWeight) || 400) >= 700);
    const need = large ? 3 : 4.5;
    const level = ratio >= (large ? 4.5 : 7) ? "passes AAA" : ratio >= need ? "passes AA" : `fails AA (needs ${need}:1)`;
    const against = backdrop === bg ? "" : " (against an assumed white background — the element's own background is transparent)";
    notes.push(`Contrast ratio ${ratio}:1 — ${level}${large ? " for large text" : ""}${against}`);
    if (ratio < need) issues.push(`Text contrast ${ratio}:1 is below the WCAG AA minimum of ${need}:1`);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "tabindex" || k === "role" || k === "alt" || k === "title" || k.startsWith("aria-")) notes.push(`\`${k}\`: \`${v}\``);
  }

  const root = parseRoot(e.html);
  const tabindex = attrs.tabindex === undefined ? null : parseInt(attrs.tabindex);
  const interactive = INTERACTIVE_ROLES.has(role) || (tabindex !== null && tabindex >= 0);
  if (root && interactive && !accessibleName(root)) issues.push("Interactive element has no accessible name");
  if (tabindex !== null && tabindex > 0) issues.push(`Positive \`tabindex\` (${tabindex}) overrides the natural focus order`);
  const focusable = interactive && (tabindex === null || tabindex >= 0);
  if (attrs["aria-hidden"] === "true" && focusable) issues.push("Focusable element is hidden from assistive technology (`aria-hidden=\"true\"`)");
  if (root) {
    const imgs = [root, ...root.querySelectorAll("*")].filter((el) => el.localName === "img" && !el.hasAttribute("alt"));
    if (imgs.length) issues.push(`${imgs.length} image${imgs.length > 1 ? "s" : ""} without an \`alt\` attribute`);
  }
  return { notes, issues };
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** Declarations of the root rule in the generated CSS (selector `.rootClass`). */
export function rootDeclarations(capture: ElementCapture): Map<string, string> {
  const css = capture.styles.computedCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const root = `.${capture.rootClass}`;
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (m[1]!.trim() !== root) continue;
    for (const d of m[2]!.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) out.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
    break;
  }
  return out;
}

/** Custom properties the element's matching stylesheet rules reference. */
export function designTokens(capture: ElementCapture): string[] {
  const names = new Set<string>();
  const texts = [...capture.styles.sourceRules.map((r) => r.cssText), capture.styles.interactionCss];
  for (const t of texts) for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) names.add(m[1]!);
  return [...names].slice(0, 40);
}

const skip = (v: string | undefined, ...defaults: string[]) => !v || defaults.includes(v);

function rows(list: [string, string | undefined, ...string[]][]): Row[] {
  return list.filter(([, v, ...d]) => !skip(v, ...d)).map(([k, v]) => [k, v!]);
}

function table(head: string, list: Row[]): string {
  if (!list.length) return "";
  const cell = (v: string) => `\`${v.replace(/\|/g, "\\|").replace(/`/g, "'")}\``;
  return `## ${head}\n\n| Property | Value |\n| --- | --- |\n${list.map(([k, v]) => `| ${k} | ${cell(v)} |`).join("\n")}\n`;
}

function block(lang: string, text: string): string {
  const body = text.length > MAX_BLOCK ? `${text.slice(0, MAX_BLOCK)}\n… (truncated: ${Math.round(text.length / 1024)} KB in total)` : text;
  const fence = body.includes("```") ? "````" : "```";
  return `${fence}${lang}\n${body.trimEnd()}\n${fence}`;
}

const fmt = (n: number) => `${Math.round(n * 100) / 100}px`;

function siteName(capture: ElementCapture): string {
  const title = capture.pageTitle.split(/\s[-–—|·]\s/)[0]?.trim();
  if (title) return title;
  try {
    return new URL(capture.pageUrl).hostname;
  } catch {
    return capture.pageUrl;
  }
}

// ---------------------------------------------------------------------------
// Page context and content
// ---------------------------------------------------------------------------

function pageContext(capture: ElementCapture, size: string): string {
  const e = capture.element;
  const placement = [...e.hierarchy, e.summary.label].join(" › ");
  return table("Page context", [
    ["Page", `${capture.pageTitle || siteName(capture)} — ${capture.pageUrl}`],
    ...(capture.viewport ? ([["Viewport", `${capture.viewport.width} × ${capture.viewport.height}px`]] as Row[]) : []),
    ["Position on page", `x ${fmt(e.rect.x)}, y ${fmt(e.rect.y)} (top-left, document coordinates)`],
    ["Rendered size", size],
    ["Placement", placement],
    ["Contains", `${e.nodeCount} element${e.nodeCount === 1 ? "" : "s"} (${e.childCount} direct child${e.childCount === 1 ? "" : "ren"})`],
  ]);
}

/** Visible text, links and assets of the component, in page order. */
export function pageContent(capture: ElementCapture): string {
  const root = parseRoot(capture.element.html);
  const parts: string[] = [];
  if (root) {
    const texts: string[] = [];
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && texts.length < 80; n = walker.nextNode()) {
      if (n.parentElement?.closest("script, style, template, noscript")) continue;
      const t = n.textContent?.replace(/\s+/g, " ").trim();
      if (t) texts.push(t.length > 200 ? `${t.slice(0, 200)}…` : t);
    }
    if (texts.length) parts.push(`Text, in order (use it verbatim):\n\n${texts.map((t) => `- "${t}"`).join("\n")}`);
    const links = [root, ...root.querySelectorAll("a[href]")]
      .filter((a) => a.localName === "a" && a.hasAttribute("href"))
      .slice(0, 30)
      .map((a) => {
        const label = a.textContent?.replace(/\s+/g, " ").trim() || a.getAttribute("aria-label") || "(no text)";
        return `- "${label.length > 80 ? `${label.slice(0, 80)}…` : label}" → \`${a.getAttribute("href")}\``;
      });
    if (links.length) parts.push(`Links:\n\n${links.join("\n")}`);
  }
  const assets = capture.assets.filter((a) => !a.url.startsWith("inline:")).slice(0, 40);
  if (assets.length) parts.push(`Assets (the page's own files):\n\n${assets.map((a) => `- ${a.type}: \`${a.url}\` (${a.source})`).join("\n")}`);
  return parts.length ? `## Content\n\n${parts.join("\n\n")}\n` : "";
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

export function aiPrompt(capture: ElementCapture): string {
  const e = capture.element;
  const s = e.summary;
  const d = rootDeclarations(capture);
  const tag = e.tagName.toLowerCase();
  const { role, explicit } = elementRole(tag, e.attributes);
  const size = `${fmt(e.rect.width)} × ${fmt(e.rect.height)}`;
  const background = s.backgroundColor !== "rgba(0, 0, 0, 0)" ? s.backgroundColor : (d.get("background-color") ?? s.backgroundColor);
  const isFlex = s.display.includes("flex");
  const isGrid = s.display.includes("grid");
  const zero = ["0px", "0"];

  const anatomy = table("Anatomy", [
    ["Tag", tag],
    ["Selector", e.selector],
    ["Role", `${role}${explicit ? "" : " (implicit)"}`],
    ["Size", size],
    ...(e.nodeCount > 1 ? ([["Elements", `${e.nodeCount} (including descendants)`]] as Row[]) : []),
  ]);

  const context = pageContext(capture, size);
  const content = pageContent(capture);

  const tokens = designTokens(capture);
  const tokenText = tokens.length
    ? `## Design tokens\n\nThe page's styles use these custom properties. Define them with the captured values so the component resolves to the same values as on the page:\n\n${tokens
        .map((t) => `- \`${t}\`${capture.styles.customProperties[t] ? ` (captured value: \`${capture.styles.customProperties[t]}\`)` : ""}`)
        .join("\n")}\n`
    : "";

  const layout = table("Layout", rows([
    ["display", s.display],
    ["position", s.position, "static"],
    ["top", d.get("top"), "auto"],
    ["right", d.get("right"), "auto"],
    ["bottom", d.get("bottom"), "auto"],
    ["left", d.get("left"), "auto"],
    ["z-index", s.zIndex, "auto"],
    ["width", d.get("width") ?? fmt(s.width)],
    ["height", d.get("height") ?? fmt(s.height)],
    ["min-width", d.get("min-width"), "auto", "0px"],
    ["max-width", d.get("max-width"), "none"],
    ["margin", boxShorthand(s.margin), ...zero],
    ["padding", boxShorthand(s.padding), ...zero],
    ["box-sizing", s.boxSizing, "content-box"],
    ["overflow", s.overflow, "visible"],
    ...(isFlex || isGrid
      ? ([
          ["gap", s.gap, "normal"],
          ["justify-content", s.justifyContent, "normal"],
          ["align-items", s.alignItems, "normal"],
        ] as [string, string, string][])
      : []),
    ...(isFlex ? ([["flex-direction", s.flexDirection, "row"], ["flex-wrap", d.get("flex-wrap"), "nowrap"]] as [string, string, string][]) : []),
    ...(isGrid ? ([["grid-template-columns", s.gridTemplateColumns, "none"], ["grid-template-rows", d.get("grid-template-rows"), "none"]] as [string, string, string][]) : []),
  ]));

  const typography = table("Typography", rows([
    ["font-family", s.fontFamily],
    ["font-size", s.fontSize],
    ["font-weight", s.fontWeight],
    ["font-style", s.fontStyle, "normal"],
    ["line-height", s.lineHeight],
    ["letter-spacing", s.letterSpacing, "normal"],
    ["text-align", s.textAlign, "start"],
    ["text-transform", s.textTransform, "none"],
    ["text-decoration", d.get("text-decoration-line") ?? d.get("text-decoration"), "none"],
  ]));

  const appearance = table("Appearance", rows([
    ["color", s.color],
    ["background-color", background],
    ["background-image", s.backgroundImage.length > 400 ? `${s.backgroundImage.slice(0, 400)}…` : s.backgroundImage, "none"],
    ["border", s.borderStyle === "none" ? undefined : `${boxShorthand(s.border)} ${s.borderStyle} ${s.borderColor}`],
    ["border-radius", s.borderRadius, ...zero],
    ["box-shadow", s.boxShadow, "none"],
    ["opacity", s.opacity, "1"],
  ]));

  const behaviourRows = table("Behaviour", rows([
    ["transition", s.transition, "all 0s ease 0s", "none 0s ease 0s"],
    ["animation", s.animation, "none", "none 0s ease 0s 1 normal none running"],
    ["cursor", s.cursor, "auto"],
  ]));
  const observed = capture.behavior.slice(0, 20).map((b) => `- ${b.kind}: ${b.description}`);
  const motion = capture.animations.filter((a) => a.source !== "css-transition").slice(0, 10)
    .map((a) => `- ${a.source}${a.name ? ` \`${a.name}\`` : ""}${a.duration ? ` — ${a.duration}ms` : ""}${a.iterations !== undefined ? `, ${a.iterations} iteration(s)` : ""}${a.easing ? `, ${a.easing}` : ""}`);
  const behaviour = [
    behaviourRows || (observed.length || motion.length ? "## Behaviour\n" : ""),
    observed.length ? `Observed behaviour:\n\n${observed.join("\n")}\n` : "",
    motion.length ? `Animations in the component:\n\n${motion.join("\n")}\n` : "",
  ].filter(Boolean).join("\n");

  const rootRe = new RegExp(`\\.${capture.rootClass}(?![\\w-])`, "g");
  const statesCss = capture.styles.interactionCss.replace(rootRe, "&").trim();
  const states = statesCss
    ? `## States\n\nThese come from the site's own \`:hover\` / \`:focus\` / \`:active\` rules (\`&\` is the component root):\n\n${block("css", statesCss)}\n`
    : "## States\n\nNo `:hover`, `:focus` or `:active` rules could be read from the page's stylesheets. Do not invent states: the component should look exactly as specified here.\n";

  const a11y = accessibility(capture, role, background);
  const accessibilityText = `## Accessibility\n\n${a11y.notes.map((n) => `- ${n}`).join("\n") || "- No accessibility attributes on the element."}\n\n${
    a11y.issues.length
      ? `Issues found on the page (for information — keep the markup as it is on the page unless I ask you to fix them):\n${a11y.issues.map((i) => `- ⚠️ ${i}`).join("\n")}`
      : "No issues found by the automated checks."
  }\n`;

  const tw = capture.styles.tailwindSuggestions;
  const implementation = `## Implementation

The HTML is the component's markup as it is on the page (sanitized: scripts and event handlers removed) and the CSS is what every element in it rendered with on the page. Together they are the source of truth: keep the same structure and apply the same values. Class names starting with \`wec-\` are generated hooks that tie the CSS to the HTML; you may rename them, but keep one per element.

### HTML

${block("html", e.html)}

### CSS

${block("css", generatedCss(capture))}

### Tailwind (root element)

${tw.length ? `An approximate Tailwind version of the root element's styles. If you use Tailwind, check every value against the CSS above and use arbitrary values where the scale does not match exactly.\n\n${block("html", `class="${tw.join(" ")}"`)}` : "No Tailwind equivalent was suggested for this element; use the CSS values."}
`;

  const warnings = [...capture.styles.warnings, ...capture.limitations];
  const caveats = warnings.length ? `\n## Capture notes\n\n${warnings.slice(0, 12).map((w) => `- ${w}`).join("\n")}\n` : "";

  const vp = capture.viewport;
  return `Build this UI component so it looks and behaves exactly as it does on the page: ${siteName(capture)} (${capture.pageUrl}).

I inspected the live element on that page and captured it below: where it
sits, its content, the styles it rendered with, its interactive states and
its markup. There is no screenshot — this spec is the only reference, so
treat every measured value as authoritative.

Rules:
- Reproduce it as it is on the page: the same markup structure, element
  order, text, images, links and icons. Do not redesign, simplify, restyle,
  reword or leave anything out, and do not add anything that is not here.
- Match every value exactly — sizes, spacing, typography, colours, borders,
  radii, shadows, layering and motion. Do not round values or swap them for
  your own design scale.
- ${vp ? `It was laid out in a ${vp.width} × ${vp.height}px viewport and must look identical at that width.` : "It must look identical at the size given under Page context."} Percentage
  widths such as \`100%\` are relative to the container it sits in on the
  page (see Page context).
- Reproduce the interactive states exactly as listed; they are part of the
  component, not extras.
- Use the asset URLs under Content — they are the page's own images, media
  and icons. Do not replace them with placeholders.
- If something cannot be reproduced exactly, tell me what and why instead
  of approximating silently.

---
# ${tag} — \`${e.selector}\`

A \`<${tag}>\` element, rendered at ${size}, with the \`${role}\` role.

${[context, anatomy, content, tokenText, layout, typography, appearance, behaviour, states, accessibilityText, implementation].filter(Boolean).join("\n")}${caveats}`;
}
