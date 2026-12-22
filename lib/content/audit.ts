// On-page audit for the Lighthouse tab: a quick local check of the page as it
// is right now (works on localhost and logged-in pages). It reads the DOM and
// the browser's own performance records, plus three requests to the site itself
// (page headers, robots.txt, sitemap) sent without cookies. No page code runs.
import { formatMs, formatSize, rate, type AuditCategory, type AuditItem, type AuditResult, type AuditStatus, type LighthouseReport, type Metric, type ResourceGroup } from "../shared/lighthouse";
import { contrastRatio } from "../shared/ai-prompt";
import { buildSelector, OWNED_ATTR } from "./dom-capture";
import { toHex } from "./page-info";

const MAX_ITEMS = 50;

type Win = Window & typeof globalThis;
interface Ctx {
  doc: Document;
  win: Win;
  /** Every element of the page itself (extension UI excluded). */
  all: Element[];
}

const rendered = (el: Element) => el.getClientRects().length > 0;
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const short = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function describe(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const text = short(clean(el.textContent), 50);
  if (text && !["style", "script", "body", "html"].includes(tag)) return `<${tag}> “${text}”`;
  const src = el.getAttribute("src") ?? el.getAttribute("href") ?? el.getAttribute("name");
  return src && !src.startsWith("data:") ? `<${tag}> ${short(src)}` : `<${tag}>`;
}

const at = (el: Element, detail?: string, label?: string): AuditItem => ({ label: label ?? describe(el), detail, selector: buildSelector(el).selector });

/** Titles for checks that found a problem. */
const PROBLEM_TITLES: Record<string, string> = {
  "contrast": "Some text has too little contrast",
  "target-size": "Touch targets are too small or too close",
  "html-lang": "Page language is missing or invalid",
  "image-alt": "Images are missing alternative text",
  "button-name": "Buttons have no name",
  "link-name": "Links have no name",
  "label": "Form fields have no label",
  "heading-order": "Headings skip levels",
  "main-landmark": "Page doesn't have exactly one main landmark",
  "duplicate-id": "Referenced ids are used more than once",
  "aria-refs": "ARIA or label references point to nothing",
  "aria-roles": "ARIA roles are not valid",
  "aria-hidden-focus": "Hidden content can be focused",
  "tabindex": "Tab order is overridden",
  "meta-viewport": "Zooming is limited",
  "frame-title": "Frames have no title",
  "list-structure": "Lists are built incorrectly",
  "video-caption": "Videos have no captions",
  "lcp-lazy": "Largest image is lazy-loaded",
  "server-response": "Server responds slowly",
  "redirects": "Page redirects before loading",
  "render-blocking": "Files block the first paint",
  "image-size": "Images are larger than needed",
  "offscreen-images": "Images below the first view load right away",
  "unsized-images": "Images have no set dimensions",
  "image-formats": "Large images use older formats",
  "compression": "Text files aren't compressed",
  "http2": "Files load over HTTP/1.1",
  "font-display": "Text may be invisible while fonts load",
  "duplicate-scripts": "Scripts are included more than once",
  "page-weight": "Page is heavy",
  "dom-size": "Page has too many elements",
  "https": "Page doesn't use HTTPS",
  "mixed-content": "Secure page includes insecure content",
  "password-http": "Password field on an insecure page",
  "security-headers": "Security headers are missing",
  "failed-requests": "Some files failed to load",
  "broken-images": "Images are broken",
  "image-aspect": "Images are stretched",
  "doctype": "Page has no HTML doctype",
  "charset": "Page doesn't use UTF-8",
  "deprecated-html": "Outdated HTML elements are used",
  "indexable": "Search engines are told not to index the page",
  "http-status": "Page returns an error status",
  "title": "Page title needs work",
  "description": "Page description needs work",
  "h1": "Page doesn't have exactly one main heading",
  "viewport": "Page isn't set up for phones",
  "canonical": "Canonical address is not valid",
  "crawlable-links": "Some links can't be followed",
  "link-text": "Link text isn't descriptive",
  "font-size": "Text is too small on phones",
  "hreflang": "Language versions are not valid",
  "structured-data": "Structured data is not valid",
  "social-tags": "Link previews are incomplete",
};

/** One check. Problems found decide the status, unless `status` is given. */
function check(
  id: string,
  title: string,
  description: string,
  problems: AuditItem[],
  o: { bad?: AuditStatus; status?: AuditStatus; display?: string; na?: boolean } = {},
): AuditResult {
  const status = o.status ?? (o.na ? "na" : problems.length ? (o.bad ?? "fail") : "pass");
  const bad = status === "fail" || status === "warn";
  return { id, title: (bad && PROBLEM_TITLES[id]) || title, description, status, score: null, display: o.display ?? (problems.length ? plural(problems.length, "item") : undefined), items: problems.slice(0, MAX_ITEMS) };
}

// ---------------------------------------------------------------------------
// Accessibility
// ---------------------------------------------------------------------------

const ROLES = new Set(
  ("alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img image insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript suggestion superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem").split(" "),
);
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]';

function textName(el: Element, win: Win, depth = 0): string {
  if (depth > 12) return "";
  let out = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) out += n.textContent;
    else if (n.nodeType === 1) {
      const c = n as Element;
      const tag = c.tagName.toLowerCase();
      if (c.getAttribute("aria-hidden") === "true" || tag === "style" || tag === "script" || win.getComputedStyle(c).display === "none") continue;
      const label = clean(c.getAttribute("aria-label")) || (tag === "img" ? clean(c.getAttribute("alt")) : "") || (tag === "svg" ? clean(c.querySelector("title")?.textContent) : "");
      out += ` ${label || textName(c, win, depth + 1) || clean(c.getAttribute("title"))} `;
    }
  }
  if (!clean(out) && el.shadowRoot) return clean(el.shadowRoot.textContent);
  return clean(out);
}

/** Simplified accessible name: enough to tell "has a name" from "has none". */
export function accessibleName(el: Element, win: Win): string {
  const doc = el.ownerDocument;
  const by = clean(el.getAttribute("aria-labelledby")).split(" ").filter(Boolean).map((id) => clean(doc.getElementById(id)?.textContent ?? doc.getElementById(id)?.getAttribute("aria-label"))).join(" ");
  if (clean(by)) return clean(by);
  const aria = clean(el.getAttribute("aria-label"));
  if (aria) return aria;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "select" || tag === "textarea") {
    const labels = [...((el as HTMLInputElement).labels ?? [])].map((l) => textName(l, win)).join(" ");
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    const own = type === "submit" || type === "reset" ? el.getAttribute("value") ?? type : type === "button" ? el.getAttribute("value") : type === "image" ? el.getAttribute("alt") : "";
    return clean(labels) || clean(own) || clean(el.getAttribute("title")) || clean(el.getAttribute("placeholder"));
  }
  if (tag === "img") return clean(el.getAttribute("alt")) || clean(el.getAttribute("title"));
  return textName(el, win) || clean(el.getAttribute("title"));
}

const mixHex = (top: string, under: string): string => {
  const a = parseInt(top.slice(7, 9) || "ff", 16) / 255;
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(ch(top, i) * a + ch(under, i) * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
};
/** Any CSS color as #rrggbbaa, or null when it is fully transparent. */
const withAlpha = (color: string): string | null => {
  const hex = toHex(color);
  return hex && (hex.length === 7 ? `${hex}ff` : hex);
};

/** Low-contrast text. Text over images, gradients or overlapping layers is counted as unknown. */
function contrast({ doc, win, all }: Ctx): AuditResult {
  const layered = new Map<Element, { el: Element; rect: DOMRect }[]>();
  const floatersOf = (parent: Element) => {
    let list = layered.get(parent);
    if (!list) {
      list = [...parent.children].filter((c) => /absolute|fixed/.test(win.getComputedStyle(c).position) && rendered(c)).map((el) => ({ el, rect: el.getBoundingClientRect() }));
      layered.set(parent, list);
    }
    return list;
  };
  const background = (el: Element): string | null => {
    const r = el.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    const layers: string[] = [];
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const cs = win.getComputedStyle(cur);
      if ((cs.backgroundImage && cs.backgroundImage !== "none") || (cs.opacity && Number(cs.opacity) < 1)) return null;
      const bg = cs.backgroundColor;
      const hex = bg ? withAlpha(bg) : null;
      if (hex) {
        layers.push(hex);
        if (hex.endsWith("ff")) break;
      }
      if (/absolute|fixed|sticky/.test(cs.position)) return null;
      const parent: Element | null = cur.parentElement;
      if (parent && floatersOf(parent).some((f) => f.el !== cur && !f.el.hasAttribute(OWNED_ATTR) && f.rect.left <= x && f.rect.right >= x && f.rect.top <= y && f.rect.bottom >= y)) return null;
    }
    return layers.reverse().reduce((under, top) => mixHex(top, under), "#ffffff");
  };
  const problems: AuditItem[] = [];
  let unknown = 0;
  for (const el of all) {
    if (!doc.body?.contains(el) || /^(script|style|noscript|template|option|title)$/i.test(el.tagName)) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && clean(n.textContent)) || !rendered(el) || el.closest('[disabled], [aria-disabled="true"], [aria-hidden="true"], svg')) continue;
    const cs = win.getComputedStyle(el);
    const size = parseFloat(cs.fontSize) || 16;
    const r = el.getBoundingClientRect();
    if (cs.visibility === "hidden" || size < 1 || r.width <= 1 || r.height <= 1) continue;
    const fill = cs.getPropertyValue("-webkit-text-fill-color") || cs.color;
    const bg = background(el);
    const fg = withAlpha(fill);
    if (!bg || !fg) {
      unknown++;
      continue;
    }
    const ratio = contrastRatio(mixHex(fg, bg), bg);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio !== null && ratio < need) problems.push(at(el, `Contrast ${ratio}:1, needs ${need}:1 (${mixHex(fg, bg)} on ${bg}, ${Math.round(size)}px)`));
  }
  return check("contrast", "Text has enough contrast", `Low-contrast text is hard or impossible for many people to read. [Learn more](https://dequeuniversity.com/rules/axe/4.10/color-contrast)${unknown ? `. ${plural(unknown, "text element")} over images, gradients or layers couldn't be measured; check them by eye.` : ""}`, problems);
}

function targetSize({ win, all }: Ctx): AuditResult {
  const targets = all
    .filter((e) => e.matches('a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="tab"]') && rendered(e))
    .slice(0, 1500)
    .filter((e) => {
      const cs = win.getComputedStyle(e);
      return cs.visibility !== "hidden" && cs.pointerEvents !== "none";
    })
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 1 && r.height > 1);
  const small = (r: DOMRect) => r.width < 24 || r.height < 24;
  const problems = targets
    .filter(({ el, r }) => {
      if (!small(r) || win.getComputedStyle(el).display === "inline") return false;
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      // A 24px circle on the control must not touch its neighbour, or a small neighbour's own circle.
      return targets.some(({ el: o, r: n }) => {
        if (o === el || o.contains(el) || el.contains(o)) return false;
        if (small(n) && Math.hypot(n.left + n.width / 2 - x, n.top + n.height / 2 - y) < 24) return true;
        return Math.hypot(Math.max(n.left - x, 0, x - n.right), Math.max(n.top - y, 0, y - n.bottom)) < 12;
      });
    })
    .map(({ el, r }) => at(el, `${Math.round(r.width)}×${Math.round(r.height)}px, too close to another control`));
  return check("target-size", "Touch targets are big enough", "Controls should be at least 24×24px or have space around them. [Learn more](https://dequeuniversity.com/rules/axe/4.10/target-size)", problems, { na: !targets.length });
}

export function accessibilityAudits(ctx: Ctx): AuditResult[] {
  const { doc, win, all } = ctx;
  const root = doc.documentElement;
  const exposed = (e: Element) => rendered(e) && !e.closest('[aria-hidden="true"], [inert]') && win.getComputedStyle(e).visibility !== "hidden";
  const pick = (sel: string) => all.filter((e) => e.matches(sel) && exposed(e));
  const unnamed = (els: Element[]) => els.filter((e) => !accessibleName(e, win)).map((e) => at(e));
  const none = (e: Element) => /^(presentation|none)$/.test(e.getAttribute("role") ?? "");

  let langProblem = "";
  const lang = root.getAttribute("lang")?.trim() ?? "";
  if (!lang) langProblem = "The <html> element has no lang attribute";
  else
    try {
      Intl.getCanonicalLocales(lang);
    } catch {
      langProblem = `“${short(lang)}” is not a valid language code`;
    }

  const images = pick('img, [role="img"], input[type="image"], area[href]');
  const buttons = pick('button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"], summary');
  const links = pick('a[href], [role="link"]');
  const fields = pick('input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]), select, textarea, [role="textbox"], [role="combobox"], [role="checkbox"], [role="switch"], [role="slider"]');
  const headings = pick("h1, h2, h3, h4, h5, h6");
  const frames = pick("iframe");
  const videos = pick("video");
  const lists = pick("ul, ol, li");

  const skipped: AuditItem[] = [];
  headings.reduce((prev, h) => {
    const level = Number(h.tagName[1]);
    if (prev && level > prev + 1) skipped.push(at(h, `Jumps from h${prev} to h${level}`));
    return level;
  }, 0);

  const refAttrs = ["aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-activedescendant", "for"];
  const referenced = new Set<string>();
  const badRefs: AuditItem[] = [];
  for (const el of all)
    for (const a of refAttrs) {
      const ids = clean(el.getAttribute(a)).split(" ").filter(Boolean);
      ids.forEach((id) => referenced.add(id));
      // aria-controls often points at content that is only added when opened.
      if (ids.length && a !== "aria-controls" && a !== "aria-owns" && !ids.some((id) => doc.getElementById(id))) badRefs.push(at(el, `${a}="${short(ids.join(" "), 60)}" matches no element`));
    }
  const byId = new Map<string, Element[]>();
  for (const el of all) if (el.id && referenced.has(el.id)) byId.set(el.id, [...(byId.get(el.id) ?? []), el]);

  const viewport = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content ?? "";
  const maxScale = Number(/maximum-scale\s*=\s*([\d.]+)/i.exec(viewport)?.[1] ?? NaN);
  const zoomOff = /user-scalable\s*=\s*(no|0)\b/i.test(viewport) || maxScale < 5;

  const badLists = lists.flatMap((l) => {
    if (l.tagName === "LI") return l.parentElement && /^(UL|OL|MENU)$/.test(l.parentElement.tagName) || l.hasAttribute("role") ? [] : [at(l, "Not inside a <ul> or <ol>")];
    if (l.hasAttribute("role")) return [];
    const odd = [...l.children].find((c) => !/^(LI|SCRIPT|TEMPLATE|STYLE)$/.test(c.tagName));
    return odd ? [at(l, `Contains a <${odd.tagName.toLowerCase()}> directly`)] : [];
  });

  const manual = (id: string, title: string, description: string) => check(id, title, description, [], { status: "manual" });
  return [
    check("html-lang", "Page language is set", "Screen readers use it to pick the right pronunciation. [Learn more](https://dequeuniversity.com/rules/axe/4.10/html-has-lang)", langProblem ? [{ label: langProblem, selector: "html" }] : []),
    check("image-alt", "Images have alternative text", "Describe informative images; use `alt=\"\"` for decorative ones. [Learn more](https://dequeuniversity.com/rules/axe/4.10/image-alt)", images.filter((i) => !none(i) && !(i.tagName === "IMG" && i.hasAttribute("alt")) && !accessibleName(i, win)).map((i) => at(i)), { na: !images.length }),
    check("button-name", "Buttons have a name", "Without one, screen readers just say “button”. [Learn more](https://dequeuniversity.com/rules/axe/4.10/button-name)", unnamed(buttons), { na: !buttons.length }),
    check("link-name", "Links have a name", "Links need text, or an image with alternative text. [Learn more](https://dequeuniversity.com/rules/axe/4.10/link-name)", unnamed(links), { na: !links.length }),
    check("label", "Form fields have labels", "Every field needs a label that says what to enter. [Learn more](https://dequeuniversity.com/rules/axe/4.10/label)", unnamed(fields), { na: !fields.length }),
    contrast(ctx),
    targetSize(ctx),
    check("heading-order", "Headings go down one level at a time", "Skipped levels make the page structure hard to follow. [Learn more](https://dequeuniversity.com/rules/axe/4.10/heading-order)", skipped, { bad: "warn", na: !headings.length }),
    check("main-landmark", "Page has one main landmark", "A `<main>` element lets people jump straight to the content. [Learn more](https://dequeuniversity.com/rules/axe/4.10/landmark-one-main)", (() => {
      const mains = pick('main, [role="main"]');
      return mains.length === 1 ? [] : mains.length ? mains.map((m) => at(m, "More than one main landmark")) : [{ label: "No <main> element found" }];
    })(), { bad: "warn" }),
    check("duplicate-id", "Referenced ids are unique", "Labels and ARIA attributes only reach the first element with a repeated id. [Learn more](https://dequeuniversity.com/rules/axe/4.10/duplicate-id-aria)", [...byId].filter(([, els]) => els.length > 1).map(([id, els]) => ({ label: `#${short(id)}`, detail: `Used ${els.length} times` }))),
    check("aria-refs", "ARIA and label references exist", "References to missing ids are ignored by assistive technology. [Learn more](https://dequeuniversity.com/rules/axe/4.10/aria-valid-attr-value)", badRefs, { bad: "warn" }),
    check("aria-roles", "ARIA roles are valid", "Unknown roles are ignored. [Learn more](https://dequeuniversity.com/rules/axe/4.10/aria-roles)", all.filter((e) => {
      const role = clean(e.getAttribute("role")).toLowerCase();
      return role && !role.split(" ").some((r) => ROLES.has(r) || r.startsWith("doc-") || r.startsWith("graphics-"));
    }).map((e) => at(e, `role="${short(e.getAttribute("role") ?? "", 40)}"`))),
    check("aria-hidden-focus", "Hidden content can't be focused", "Keyboard users land on controls that screen readers don't announce. [Learn more](https://dequeuniversity.com/rules/axe/4.10/aria-hidden-focus)", all.filter((e) => e.matches(FOCUSABLE) && !(Number(e.getAttribute("tabindex")) < 0) && e.closest('[aria-hidden="true"]') && !e.closest("[inert]") && rendered(e) && win.getComputedStyle(e).visibility !== "hidden").map((e) => at(e))),
    check("tabindex", "Tab order follows the page", "A `tabindex` above 0 overrides the natural order and confuses keyboard users. [Learn more](https://dequeuniversity.com/rules/axe/4.10/tabindex)", all.filter((e) => Number(e.getAttribute("tabindex")) > 0).map((e) => at(e, `tabindex="${e.getAttribute("tabindex")}"`)), { bad: "warn" }),
    check("meta-viewport", "Zooming is allowed", "People with low vision need to zoom in. [Learn more](https://dequeuniversity.com/rules/axe/4.10/meta-viewport)", zoomOff ? [{ label: viewport }] : []),
    check("frame-title", "Frames have titles", "Titles tell screen reader users what a frame contains. [Learn more](https://dequeuniversity.com/rules/axe/4.10/frame-title)", unnamed(frames), { na: !frames.length }),
    check("list-structure", "Lists are built correctly", "`<li>` belongs in `<ul>` or `<ol>`, which should contain only list items. [Learn more](https://dequeuniversity.com/rules/axe/4.10/list)", badLists, { na: !lists.length }),
    check("video-caption", "Videos have captions", "Captions make videos usable without sound. [Learn more](https://dequeuniversity.com/rules/axe/4.10/video-caption)", videos.filter((v) => !(v as HTMLVideoElement).muted && !v.hasAttribute("muted") && !v.querySelector('track[kind="captions"], track[kind="subtitles"], track:not([kind])')).map((v) => at(v)), { bad: "warn", na: !videos.length }),
    manual("keyboard", "Everything works with the keyboard", "Use Tab, Enter, Space and the arrow keys: you should reach and use every control, always see where the focus is, and never get stuck."),
    manual("screen-reader", "The page makes sense in a screen reader", "Listen to the page with VoiceOver, NVDA or TalkBack. The order should match what you see, and changes should be announced."),
  ];
}

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------

const resources = (win: Win) => ((win.performance?.getEntriesByType?.("resource") ?? []) as PerformanceResourceTiming[]).filter((r) => /^https?:/.test(r.name));

export function resourceKind(url: string, initiator: string): string {
  const path = (url.split(/[?#]/)[0] ?? "").toLowerCase();
  if (/\.(woff2?|ttf|otf|eot)$/.test(path)) return "Fonts";
  if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/.test(path)) return "Images";
  if (/\.css$/.test(path)) return "Stylesheets";
  if (/\.m?js$/.test(path) || initiator === "script") return "Scripts";
  if (/\.(mp4|webm|mov|m3u8|mp3|ogg|wav|m4a)$/.test(path) || initiator === "video" || initiator === "audio") return "Media";
  if (initiator === "img" || initiator === "image" || initiator === "input") return "Images";
  if (initiator === "link") return "Stylesheets";
  if (initiator === "iframe" || initiator === "frame") return "Frames";
  if (initiator === "fetch" || initiator === "xmlhttprequest" || initiator === "beacon") return "Data";
  return "Other";
}

const fileName = (url: string) => {
  try {
    const u = new URL(url);
    return short(`${u.pathname.split("/").filter(Boolean).pop() ?? u.hostname}`, 60);
  } catch {
    return short(url, 60);
  }
};
const fileItem = (r: { name: string }, detail: string): AuditItem => ({ label: fileName(r.name), detail, url: r.name });
/** Same site, by the last two host labels (good enough for grouping). */
const site = (host: string) => host.split(".").slice(-2).join(".");

type LayoutShift = PerformanceEntry & { value: number; hadRecentInput: boolean };
type Lcp = PerformanceEntry & { element?: Element | null; url?: string; renderTime: number; loadTime: number };
type EventTiming = PerformanceEntry & { interactionId?: number };

/** Entries the browser recorded before the audit started. */
function recorded<T extends PerformanceEntry>(win: Win, type: string, extra: object = {}): Promise<T[]> {
  const PO = win.PerformanceObserver;
  if (!PO?.supportedEntryTypes?.includes(type)) return Promise.resolve([]);
  return new Promise((resolve) => {
    const out: T[] = [];
    const po = new PO((l) => out.push(...(l.getEntries() as T[])));
    po.observe({ type, buffered: true, ...extra });
    setTimeout(() => {
      out.push(...(po.takeRecords() as T[]));
      po.disconnect();
      resolve(out);
    }, 200);
  });
}

/** CLS: the worst burst of shifts (gaps under 1s, at most 5s long). */
export function layoutShiftScore(shifts: { startTime: number; value: number; hadRecentInput: boolean }[]): number {
  let max = 0, sum = 0, first = 0, last = 0;
  for (const s of shifts) {
    if (s.hadRecentInput) continue;
    if (sum && s.startTime - last < 1000 && s.startTime - first < 5000) sum += s.value;
    else {
      sum = s.value;
      first = s.startTime;
    }
    last = s.startTime;
    max = Math.max(max, sum);
  }
  return max;
}

async function performanceAudits({ doc, win, all }: Ctx): Promise<{ metrics: Metric[]; audits: AuditResult[]; groups: ResourceGroup[]; warnings: string[] }> {
  const nav = win.performance?.getEntriesByType?.("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined;
  const [paints, lcps, shifts, tasks, events, visibility] = await Promise.all([
    recorded(win, "paint"),
    recorded<Lcp>(win, "largest-contentful-paint"),
    recorded<LayoutShift>(win, "layout-shift"),
    recorded(win, "longtask"),
    recorded<EventTiming>(win, "event", { durationThreshold: 16 }),
    recorded(win, "visibility-state"),
  ]);
  const start = nav?.activationStart ?? 0;
  const since = (t: number) => Math.max(0, t - start);
  const metrics: Metric[] = [];
  const add = (id: string, title: string, value: number | undefined, good: number, poor: number, format = formatMs) => {
    if (value !== undefined) metrics.push({ id, title, display: format(value), rating: rate(value, good, poor) });
  };
  const fcp = paints.find((p) => p.name === "first-contentful-paint");
  const lcp = lcps.at(-1);
  const ttfb = nav?.responseStart ? since(nav.responseStart) : undefined;
  const loadEnd = nav?.loadEventEnd ? since(nav.loadEventEnd) : undefined;
  const blocking = fcp ? tasks.filter((t) => t.startTime >= fcp.startTime).reduce((n, t) => n + Math.max(0, t.duration - 50), 0) : undefined;
  const interactions = events.filter((e) => e.interactionId).map((e) => e.duration);
  add("fcp", "First Contentful Paint", fcp && since(fcp.startTime), 1800, 3000);
  add("lcp", "Largest Contentful Paint", lcp && since(lcp.startTime), 2500, 4000);
  if (win.PerformanceObserver?.supportedEntryTypes?.includes("layout-shift")) add("cls", "Cumulative Layout Shift", layoutShiftScore(shifts), 0.1, 0.25, (v) => v.toFixed(2));
  if (win.PerformanceObserver?.supportedEntryTypes?.includes("longtask")) add("tbt", "Blocking time", blocking, 200, 600);
  if (interactions.length) add("inp", "Slowest interaction", Math.max(...interactions), 200, 500);
  add("ttfb", "Time to First Byte", ttfb, 800, 1800);
  if (loadEnd) metrics.push({ id: "load", title: "Page loaded", display: formatMs(loadEnd), rating: null });

  const files = resources(win);
  const size = (r: PerformanceResourceTiming) => r.encodedBodySize || r.transferSize;
  const byUrl = new Map(files.map((r) => [r.name, r]));
  const groupMap = new Map<string, ResourceGroup>();
  const count = (type: string, bytes: number) => {
    const g = groupMap.get(type) ?? { type, count: 0, bytes: 0, unknown: 0 };
    g.count++;
    g.bytes += bytes;
    if (!bytes) g.unknown++;
    groupMap.set(type, g);
  };
  if (nav) count("Page", nav.encodedBodySize);
  for (const r of files) count(resourceKind(r.name, r.initiatorType), size(r));
  const groups = [...groupMap.values()].sort((a, b) => b.bytes - a.bytes);
  const total = groups.reduce((n, g) => n + g.bytes, 0);
  const unknown = groups.reduce((n, g) => n + g.unknown, 0);

  const images = all.filter((e): e is HTMLImageElement => e.tagName === "IMG" && rendered(e));
  const dpr = win.devicePixelRatio || 1;
  const lcpEl = lcp?.element ?? null;
  const oversized = images.flatMap((i) => {
    // With srcset the browser already picks a file, and naturalWidth isn't the file's width.
    if (i.hasAttribute("srcset") || i.closest("picture") || !i.naturalWidth || /\.svg(?:[?#]|$)|^data:/i.test(i.currentSrc)) return [];
    const used = i.clientWidth * i.clientHeight * dpr * dpr;
    const share = 1 - used / (i.naturalWidth * i.naturalHeight);
    const waste = share * (byUrl.has(i.currentSrc) ? size(byUrl.get(i.currentSrc)!) : 0);
    if (!used || share < 0.55 || (waste ? waste < 4096 : i.naturalWidth * i.naturalHeight - used < 100_000)) return [];
    return [{ ...at(i, `File is ${i.naturalWidth}×${i.naturalHeight}, shown at ${i.clientWidth}×${i.clientHeight}${waste ? `; about ${formatSize(waste)} could be saved` : ""}`), url: i.currentSrc }];
  });
  const docTop = (e: Element) => e.getBoundingClientRect().top + win.scrollY;
  const offscreen = images.filter((i) => i.loading !== "lazy" && !i.currentSrc.startsWith("data:") && docTop(i) > win.innerHeight * 1.5);
  const unsized = images.filter((i) => {
    if (i.hasAttribute("width") && i.hasAttribute("height")) return false;
    const cs = win.getComputedStyle(i);
    if (/absolute|fixed/.test(cs.position) || cs.aspectRatio && cs.aspectRatio !== "auto") return false;
    const map = i.computedStyleMap?.();
    const fixed = (p: string) => /^[\d.]+(px|rem|em|vh|vw)$/.test(String(map?.get(p) ?? i.style.getPropertyValue(p)));
    return !(fixed("height"));
  });
  const oldFormat = files.filter((r) => /\.(png|jpe?g|gif)(?:[?#]|$)/i.test(r.name) && size(r) > 50 * 1024);
  const blockingFiles = files.filter((r) => (r as PerformanceResourceTiming & { renderBlockingStatus?: string }).renderBlockingStatus === "blocking");
  const uncompressed = [...(nav ? [nav] : []), ...files].filter((r) => r.decodedBodySize > 1400 && r.encodedBodySize === r.decodedBodySize && (r === nav || /Scripts|Stylesheets|Data/.test(resourceKind(r.name, r.initiatorType)) || /\.svg(?:[?#]|$)/.test(r.name)));
  const h1 = new Map<string, number>();
  for (const r of files) if (r.nextHopProtocol === "http/1.1") h1.set(new URL(r.name).origin, (h1.get(new URL(r.name).origin) ?? 0) + 1);
  const third = new Map<string, { count: number; bytes: number }>();
  const here = win.location.hostname;
  for (const r of files) {
    const host = new URL(r.name).hostname;
    if (site(host) === site(here)) continue;
    const t = third.get(host) ?? { count: 0, bytes: 0 };
    third.set(host, { count: t.count + 1, bytes: t.bytes + size(r) });
  }
  const scripts = new Map<string, number>();
  for (const s of all) if (s.tagName === "SCRIPT" && (s as HTMLScriptElement).src) scripts.set((s as HTMLScriptElement).src, (scripts.get((s as HTMLScriptElement).src) ?? 0) + 1);
  const slowFonts = [...(doc.fonts ?? [])].filter((f) => f.status === "loaded" && (f.display === "auto" || f.display === "block"));
  const deepest = all.reduce((m, e) => (e.childElementCount > m.childElementCount && doc.body.contains(e) ? e : m), doc.body);
  const bySize = files.filter(size).sort((a, b) => size(b) - size(a)).slice(0, 10);
  const bySlow = [...files].sort((a, b) => b.duration - a.duration).slice(0, 10);

  const ratingStatus = (value: number, good: number, poor: number): AuditStatus => ({ good: "pass", average: "warn", poor: "fail" } as const)[rate(value, good, poor)];
  const audits = [
    check("lcp-element", "Largest content element", "The biggest thing in the first view. Loading it sooner makes the page feel faster. [Learn more](https://web.dev/articles/optimize-lcp)", lcpEl?.isConnected ? [{ ...at(lcpEl), url: lcp?.url || undefined }] : [], { status: lcpEl?.isConnected ? "info" : "na", display: lcp && formatMs(since(lcp.startTime)) }),
    check("lcp-lazy", "Largest image isn't lazy-loaded", "Lazy loading delays the most important image. Remove `loading=\"lazy\"` and consider `fetchpriority=\"high\"`. [Learn more](https://web.dev/articles/lcp-lazy-loading)", lcpEl?.tagName === "IMG" && (lcpEl as HTMLImageElement).loading === "lazy" ? [at(lcpEl)] : [], { na: lcpEl?.tagName !== "IMG" }),
    check("server-response", "Server responds quickly", "Everything else waits for the first byte. [Learn more](https://web.dev/articles/ttfb)", [], { status: ttfb === undefined ? "na" : ratingStatus(ttfb, 800, 1800), display: ttfb === undefined ? undefined : formatMs(ttfb) }),
    check("redirects", "No redirects before the page", "Each redirect adds a round trip. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/redirects)", nav?.redirectCount ? [{ label: plural(nav.redirectCount, "redirect"), detail: formatMs(nav.redirectEnd - nav.redirectStart) }] : [], { bad: "warn" }),
    check("render-blocking", "Nothing blocks the first paint", "Defer scripts and load only the CSS the first view needs. [Learn more](https://web.dev/articles/critical-rendering-path/render-blocking-css)", blockingFiles.map((r) => fileItem(r, `${formatMs(r.duration)}${size(r) ? ` · ${formatSize(size(r))}` : ""}`)), { bad: "warn" }),
    check("image-size", "Images fit the size they're shown at", "Serve smaller files, or use `srcset`. [Learn more](https://web.dev/articles/serve-images-with-correct-dimensions)", oversized, { bad: "warn", na: !images.length }),
    check("offscreen-images", "Images below the first view load lazily", "Add `loading=\"lazy\"` to images further down the page. [Learn more](https://web.dev/articles/browser-level-image-lazy-loading)", offscreen.map((i) => ({ ...at(i), url: i.currentSrc })), { bad: "warn", na: !images.length }),
    check("unsized-images", "Images have set dimensions", "Set `width` and `height` so the page doesn't jump as images load. [Learn more](https://web.dev/articles/optimize-cls#images-without-dimensions)", unsized.map((i) => at(i)), { bad: "warn", na: !images.length }),
    check("image-formats", "Large images use modern formats", "WebP and AVIF are usually much smaller than PNG, JPEG and GIF. [Learn more](https://web.dev/articles/choose-the-right-image-format)", oldFormat.map((r) => fileItem(r, formatSize(size(r)))), { bad: "warn" }),
    check("compression", "Text files are compressed", "Turn on Brotli or gzip on the server. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/uses-text-compression)", uncompressed.map((r) => fileItem(r, `${formatSize(r.decodedBodySize)} uncompressed`)), { bad: "warn" }),
    check("http2", "Uses HTTP/2 or HTTP/3", "HTTP/1.1 downloads only a few files at once. [Learn more](https://developer.chrome.com/docs/lighthouse/best-practices/uses-http2)", [...h1].filter(([, n]) => n >= 6).map(([origin, n]) => ({ label: origin, detail: `${plural(n, "file")} over HTTP/1.1` })), { bad: "warn" }),
    check("font-display", "Text shows while fonts load", "Use `font-display: swap` or `optional` to avoid invisible text. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/font-display)", slowFonts.map((f) => ({ label: `${f.family.replace(/["']/g, "")} ${f.weight}`, detail: `font-display: ${f.display}` })), { bad: "warn" }),
    check("duplicate-scripts", "Scripts are included once", "The same file is requested by more than one script tag.", [...scripts].filter(([, n]) => n > 1).map(([url, n]) => ({ label: fileName(url), detail: `Included ${n} times`, url })), { bad: "warn" }),
    check("page-weight", "Page weight is reasonable", "Heavy pages are slow and cost visitors data. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/total-byte-weight)", bySize.map((r) => fileItem(r, formatSize(size(r)))), { status: ratingStatus(total, 2667 * 1024, 4000 * 1024), display: `${formatSize(total)}${unknown ? `, plus ${plural(unknown, "file")} of unknown size` : ""}` }),
    check("dom-size", "Page has a reasonable number of elements", "Very large pages use more memory and make styling slower. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/dom-size)", [at(deepest, `Most children: ${deepest.childElementCount}`)], { status: ratingStatus(all.length, 800, 1400), display: `${all.length.toLocaleString("en")} elements` }),
    check("slow-requests", "Slowest requests", "The files that took longest to arrive.", bySlow.map((r) => fileItem(r, formatMs(r.duration))), { status: bySlow.length ? "info" : "na", display: undefined }),
    check("third-parties", "Third-party servers", "Files loaded from other sites. Each one adds a connection and is outside your control. [Learn more](https://web.dev/articles/optimizing-content-efficiency-loading-third-party-javascript)", [...third].sort((a, b) => b[1].bytes - a[1].bytes || b[1].count - a[1].count).map(([host, t]) => ({ label: host, detail: `${plural(t.count, "file")}${t.bytes ? ` · ${formatSize(t.bytes)}` : ""}` })), { status: third.size ? "info" : "pass", display: third.size ? plural(third.size, "server") : "None" }),
    check("long-tasks", "Main thread isn't blocked for long", "Tasks over 50 ms make the page feel stuck. [Learn more](https://web.dev/articles/optimize-long-tasks)", [...tasks].sort((a, b) => b.duration - a.duration).slice(0, 10).map((t) => ({ label: formatMs(t.duration), detail: `Started at ${formatMs(since(t.startTime))}` })), { bad: "info", display: tasks.length ? plural(tasks.length, "long task") : undefined }),
  ];
  const warnings: string[] = [];
  if ((visibility[0]?.name ?? "") === "hidden") warnings.push("This page loaded in a background tab, so its load times aren't reliable. Reload it and run the audit again.");
  if (files.length === 250) warnings.push("The browser stopped recording files at 250, so page weight and request lists may be incomplete.");
  return { metrics, audits, groups, warnings };
}

// ---------------------------------------------------------------------------
// Best practices and SEO
// ---------------------------------------------------------------------------

export interface SiteInfo {
  /** Response headers of the page, or null when they couldn't be read. */
  headers: Headers | null;
  status: number | null;
  /** Contents of robots.txt; "" when there is none, null when unknown. */
  robots: string | null;
  sitemap: string | null;
}

/** Ask the site itself, without cookies, for its headers, robots.txt and sitemap. */
async function readSite(win: Win): Promise<SiteInfo> {
  const { origin, protocol, href } = win.location;
  const info: SiteInfo = { headers: null, status: null, robots: null, sitemap: null };
  if (!/^https?:$/.test(protocol)) return info;
  const get = (url: string, method = "GET") => fetch(url, { method, credentials: "omit", signal: AbortSignal.timeout(8000) }).catch(() => null);
  const [page, robots] = await Promise.all([get(href.split("#")[0]!, "HEAD"), get(`${origin}/robots.txt`)]);
  if (page) {
    info.status = page.status;
    if (page.ok) info.headers = page.headers;
  }
  if (robots) {
    const text = robots.ok ? (await robots.text().catch(() => "")).slice(0, 500_000) : "";
    info.robots = /^\s*</.test(text) ? "" : text;
  }
  const listed = /^\s*sitemap:\s*(\S+)/im.exec(info.robots ?? "")?.[1];
  if (listed) info.sitemap = listed;
  else {
    const s = await get(`${origin}/sitemap.xml`, "HEAD");
    if (s?.ok && /xml/i.test(s.headers.get("content-type") ?? "")) info.sitemap = `${origin}/sitemap.xml`;
  }
  return info;
}

/** Whether robots.txt lets search engines crawl `path` (longest match wins). */
export function robotsAllows(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const [key, value] = [m[1]!.toLowerCase(), m[2]!.trim()];
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (value) groups.at(-1)?.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  const mine = groups.filter((g) => g.agents.includes("googlebot"));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const hit = rules
    .filter((r) => {
      const end = r.pattern.endsWith("$");
      const parts = (end ? r.pattern.slice(0, -1) : r.pattern).split("*");
      let pos = 0;
      for (const [i, p] of parts.entries()) {
        const found = i === 0 ? (path.startsWith(p) ? 0 : -1) : end && i === parts.length - 1 ? (path.length - p.length >= pos && path.endsWith(p) ? path.length - p.length : -1) : path.indexOf(p, pos);
        if (found < 0) return false;
        pos = found + p.length;
      }
      return !end || pos === path.length;
    })
    .sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow))[0];
  return hit?.allow ?? true;
}

export function bestPracticeAudits({ doc, win, all }: Ctx, info: SiteInfo): AuditResult[] {
  const https = win.location.protocol === "https:";
  const local = /^(localhost|127\.|\[::1\])|\.localhost$/.test(win.location.hostname);
  const images = all.filter((e): e is HTMLImageElement => e.tagName === "IMG" && rendered(e));
  const insecure = https ? all.flatMap((e) => ["src", "action", "data"].flatMap((a) => (/^http:\/\//i.test(e.getAttribute(a) ?? "") ? [at(e, `${a}="${short(e.getAttribute(a)!)}"`)] : []))) : [];
  const h = info.headers;
  const csp = `${h?.get("content-security-policy") ?? ""} ${doc.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy" i]')?.content ?? ""}`.trim();
  const missing: AuditItem[] = !h ? [] : [
    ...(https && !h.get("strict-transport-security") ? [{ label: "Strict-Transport-Security", detail: "Keeps browsers on HTTPS" }] : []),
    ...(!csp ? [{ label: "Content-Security-Policy", detail: "Limits what injected scripts can do" }] : []),
    ...(!h.get("x-frame-options") && !/frame-ancestors/i.test(csp) ? [{ label: "X-Frame-Options or frame-ancestors", detail: "Stops other sites from framing the page" }] : []),
    ...(!/nosniff/i.test(h.get("x-content-type-options") ?? "") ? [{ label: "X-Content-Type-Options", detail: "Stops browsers from guessing file types" }] : []),
    ...(!h.get("referrer-policy") && !doc.querySelector('meta[name="referrer"]') ? [{ label: "Referrer-Policy", detail: "Controls which addresses are shared with other sites" }] : []),
  ];
  const failed = resources(win).filter((r) => r.responseStatus >= 400);
  const passwords = all.filter((e) => e.matches('input[type="password"]'));
  return [
    check("https", "Uses HTTPS", "HTTPS protects visitors from tampering and snooping. [Learn more](https://developer.chrome.com/docs/lighthouse/pwa/is-on-https)", https || local ? [] : [{ label: win.location.origin }]),
    check("mixed-content", "No insecure content on a secure page", "Browsers block or warn about `http://` content on HTTPS pages. [Learn more](https://web.dev/articles/what-is-mixed-content)", insecure, { na: !https }),
    check("password-http", "Password fields are on a secure page", "Passwords sent over HTTP can be read by others.", https || local ? [] : passwords.map((e) => at(e, undefined, "Password field")), { na: !passwords.length }),
    check("security-headers", "Security headers are set", "These response headers add protection against common attacks. [Learn more](https://web.dev/articles/security-headers)", missing, { bad: "warn", na: !h, display: missing.length ? `${missing.length} missing` : undefined }),
    check("failed-requests", "All files loaded", "Files that returned an error.", failed.map((r) => fileItem(r, `HTTP ${r.responseStatus}`))),
    check("broken-images", "Images display", "These images failed to load.", images.filter((i) => i.complete && !i.naturalWidth && i.getAttribute("src")).map((i) => at(i, undefined, i.currentSrc && !i.currentSrc.startsWith("data:") ? short(i.currentSrc) : undefined)), { na: !images.length }),
    check("image-aspect", "Images aren't stretched", "Shown proportions should match the file's. [Learn more](https://developer.chrome.com/docs/lighthouse/best-practices/image-aspect-ratio)", images.filter((i) => {
      const [w, ht] = [i.clientWidth, i.clientHeight];
      if (!i.naturalWidth || w < 6 || ht < 6 || win.getComputedStyle(i).objectFit !== "fill" || /\.svg(?:[?#]|$)/i.test(i.currentSrc)) return false;
      const cs = win.getComputedStyle(i);
      const [iw, ih] = [w - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), ht - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)];
      return Math.abs(iw / ih / (i.naturalWidth / i.naturalHeight) - 1) > 0.05 && Math.abs(ih - iw * (i.naturalHeight / i.naturalWidth)) > 2;
    }).map((i) => at(i, `File ${i.naturalWidth}×${i.naturalHeight}, shown ${i.clientWidth}×${i.clientHeight}`)), { bad: "warn", na: !images.length }),
    check("doctype", "Has the HTML doctype", "Without `<!DOCTYPE html>`, browsers fall back to old layout rules. [Learn more](https://developer.chrome.com/docs/lighthouse/best-practices/doctype)", doc.compatMode === "BackCompat" ? [{ label: "The page is in quirks mode" }] : []),
    check("charset", "Declares UTF-8", "A missing or old character set can garble text. [Learn more](https://developer.chrome.com/docs/lighthouse/best-practices/charset)", doc.characterSet.toUpperCase() === "UTF-8" ? [] : [{ label: doc.characterSet }], { bad: "warn" }),
    check("deprecated-html", "No outdated HTML elements", "These elements are obsolete; use CSS or current elements instead.", all.filter((e) => /^(font|center|marquee|blink|big|strike|tt|frame|frameset|applet|acronym|dir|basefont|nobr)$/i.test(e.tagName) && e.namespaceURI === "http://www.w3.org/1999/xhtml").map((e) => at(e)), { bad: "warn" }),
  ];
}

const GENERIC_LINKS = /^(click here|click this|go|here|information|learn more|more|more info|more information|read more|right here|see more|start|this|link|details)$/i;

export function seoAudits({ doc, win, all }: Ctx, info: SiteInfo): AuditResult[] {
  const url = win.location.href;
  const meta = (n: string) => clean(doc.querySelector<HTMLMetaElement>(`meta[name="${n}" i]`)?.content);
  const title = clean(doc.title);
  const description = meta("description");
  const canonicals = [...doc.querySelectorAll<HTMLLinkElement>('link[rel~="canonical" i]')];
  const canonical = canonicals[0];
  const canonicalProblems: AuditItem[] = [];
  if (new Set(canonicals.map((c) => c.href)).size > 1) canonicalProblems.push(...canonicals.map((c) => ({ label: c.href, detail: "Several different canonical addresses" })));
  else if (canonical && !/^https?:\/\//i.test(canonical.getAttribute("href") ?? "")) canonicalProblems.push({ label: canonical.getAttribute("href") || "(empty)", detail: "Should be a full address" });
  const noindex: AuditItem[] = [];
  for (const n of ["robots", "googlebot"]) if (/noindex|none/i.test(meta(n))) noindex.push({ label: `<meta name="${n}" content="${short(meta(n))}">` });
  const xRobots = info.headers?.get("x-robots-tag") ?? "";
  if (/noindex|none/i.test(xRobots)) noindex.push({ label: `X-Robots-Tag: ${short(xRobots)}` });
  if (info.robots && !robotsAllows(info.robots, win.location.pathname + win.location.search)) noindex.push({ label: "Blocked by robots.txt", url: `${win.location.origin}/robots.txt` });
  const nav = win.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const status = nav?.responseStatus || info.status;

  const links = all.filter((e): e is HTMLAnchorElement => e.tagName === "A" && rendered(e));
  const h1s = all.filter((e) => e.tagName === "H1" && rendered(e));
  const hreflang = [...doc.querySelectorAll<HTMLLinkElement>('link[rel~="alternate"][hreflang]')];
  const badLang = hreflang.filter((l) => {
    if (l.hreflang.toLowerCase() === "x-default") return false;
    try {
      Intl.getCanonicalLocales(l.hreflang);
      return !/^https?:\/\//i.test(l.getAttribute("href") ?? "");
    } catch {
      return true;
    }
  });

  const types = new Set<string>();
  const badData: AuditItem[] = [];
  const blocks = [...doc.querySelectorAll('script[type="application/ld+json" i]')];
  const walk = (v: unknown, depth = 0): void => {
    if (depth > 6 || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const t = (v as Record<string, unknown>)["@type"];
    for (const x of Array.isArray(t) ? t : [t]) if (typeof x === "string") types.add(x);
    walk((v as Record<string, unknown>)["@graph"], depth + 1);
  };
  blocks.forEach((b, i) => {
    try {
      walk(JSON.parse(b.textContent ?? ""));
    } catch (e) {
      badData.push({ label: `Block ${i + 1} is not valid JSON`, detail: short(e instanceof Error ? e.message : String(e), 160) });
    }
  });

  let small = 0, totalText = 0;
  const smallEls: { el: Element; n: number; px: number }[] = [];
  for (const el of all) {
    const n = [...el.childNodes].reduce((s, c) => s + (c.nodeType === 3 ? clean(c.textContent).length : 0), 0);
    if (!n || /^(script|style|noscript|template|title)$/i.test(el.tagName) || !rendered(el)) continue;
    totalText += n;
    const px = parseFloat(win.getComputedStyle(el).fontSize);
    if (px < 12) {
      small += n;
      smallEls.push({ el, n, px });
    }
  }
  const legible = totalText ? 1 - small / totalText : 1;
  const social = ["og:title", "og:description", "og:image", "og:url", "twitter:card"].filter((p) => !doc.querySelector<HTMLMetaElement>(`meta[property="${p}"], meta[name="${p}"]`)?.content);
  const length = (text: string, min: number, max: number) => (!text ? undefined : text.length < min || text.length > max ? `${text.length} characters; aim for ${min}–${max}` : undefined);
  const titleLength = length(title, 10, 65);
  const descLength = length(description, 50, 165);

  return [
    check("indexable", "Search engines can index the page", "The page asks search engines not to list it. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/is-crawlable)", noindex),
    check("http-status", "Page returns a success status", "Error pages aren't indexed. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/http-status-code)", status && status >= 400 ? [{ label: `HTTP ${status}` }] : [], { na: !status, display: status ? `HTTP ${status}` : undefined }),
    check("title", "Page has a title", "Search results use it as the headline. [Learn more](https://dequeuniversity.com/rules/axe/4.10/document-title)", !title ? [{ label: "No title" }] : titleLength ? [{ label: title, detail: titleLength }] : [], { bad: title ? "warn" : "fail", display: title ? plural(title.length, "character") : "Missing" }),
    check("description", "Page has a description", "Search results often show it under the title. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/meta-description)", !description ? [{ label: "No meta description" }] : descLength ? [{ label: description, detail: descLength }] : [], { bad: description ? "warn" : "fail", display: description ? plural(description.length, "character") : "Missing" }),
    check("h1", "Page has one main heading", "One `<h1>` should say what the page is about.", h1s.length === 1 ? [] : h1s.length ? h1s.map((e) => at(e)) : [{ label: "No <h1> found" }], { bad: "warn", display: h1s.length === 1 ? undefined : plural(h1s.length, "h1 heading") }),
    check("viewport", "Page is set up for phones", "Add `<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">`. [Learn more](https://developer.chrome.com/docs/lighthouse/pwa/viewport)", /width|initial-scale/.test(meta("viewport")) ? [] : [{ label: meta("viewport") || "No viewport tag" }]),
    check("canonical", "Canonical address is valid", "Tells search engines which address to list when there are several. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/canonical)", canonicalProblems, { na: !canonical, display: canonical && !canonicalProblems.length ? (canonical.href.split("#")[0] === url.split("#")[0] ? "This page" : canonical.href) : undefined }),
    check("crawlable-links", "Links can be followed", "Search engines only follow `<a>` elements with a real address. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/crawlable-anchors)", links.filter((a) => {
      const href = a.getAttribute("href");
      return href === null ? !a.id && !a.getAttribute("name") && !a.hasAttribute("role") : /^\s*javascript:/i.test(href);
    }).map((a) => at(a, a.hasAttribute("href") ? `href="${short(a.getAttribute("href")!, 40)}"` : "No href")), { bad: "warn", na: !links.length }),
    check("link-text", "Link text is descriptive", "“Learn more” doesn't say where a link goes. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/link-text)", links.filter((a) => a.hasAttribute("href") && GENERIC_LINKS.test(accessibleName(a, win))).map((a) => at(a, a.href)), { bad: "warn", na: !links.length }),
    check("font-size", "Text is readable on phones", "Most text should be at least 12px. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/font-size)", legible < 0.6 ? smallEls.sort((a, b) => b.n - a.n).map((s) => at(s.el, `${s.px}px`)) : [], { bad: "warn", na: !totalText, display: totalText ? `${Math.round(legible * 100)}% is 12px or larger` : undefined }),
    check("hreflang", "Language versions are valid", "Each `hreflang` needs a valid language code and a full address. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/hreflang)", badLang.map((l) => ({ label: `${l.hreflang} → ${l.getAttribute("href") ?? ""}` })), { na: !hreflang.length }),
    check("structured-data", "Structured data is valid", "JSON-LD can add details such as prices and ratings to search results. [Learn more](https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data)", badData, { na: !blocks.length, display: types.size ? [...types].slice(0, 8).join(", ") : undefined }),
    check("social-tags", "Link previews are set up", "Open Graph and Twitter tags control how the page looks when shared.", social.map((p) => ({ label: p, detail: "Missing" })), { bad: "warn", display: social.length ? `${social.length} missing` : undefined }),
    check("robots-txt", "Site has a robots.txt", "Tells crawlers which pages to visit. [Learn more](https://developer.chrome.com/docs/lighthouse/seo/invalid-robots-txt)", [], { status: info.robots === null ? "na" : info.robots ? "pass" : "info", display: info.robots === "" ? "Not found" : undefined }),
    check("sitemap", "Site has a sitemap", "Helps search engines find every page.", [], { status: info.robots === null ? "na" : info.sitemap ? "pass" : "info", display: info.robots === null ? undefined : info.sitemap ?? "Not found in robots.txt or at /sitemap.xml" }),
  ];
}

export function pageContext(doc: Document, win: Win): Ctx {
  return { doc, win, all: [...doc.querySelectorAll("*")].filter((e) => !e.closest(`[${OWNED_ATTR}]`)) };
}

export async function auditPage(doc: Document, win: Win): Promise<LighthouseReport> {
  const ctx = pageContext(doc, win);
  const [perf, info] = await Promise.all([performanceAudits(ctx), readSite(win)]);
  const category = (id: string, title: string, audits: AuditResult[]): AuditCategory => ({ id, title, score: null, audits });
  return {
    source: "page",
    url: win.location.href,
    at: new Date().toISOString(),
    metrics: perf.metrics,
    categories: [
      category("performance", "Performance", perf.audits),
      category("accessibility", "Accessibility", accessibilityAudits(ctx)),
      category("best-practices", "Best Practices", bestPracticeAudits(ctx, info)),
      category("seo", "SEO", seoAudits(ctx, info)),
    ],
    resources: perf.groups,
    warnings: perf.warnings,
  };
}
