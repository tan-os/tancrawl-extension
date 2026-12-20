// Page-wide overview for the Assets and Styles tabs: every asset the page
// references or loaded, the colors and type styles in use, and its metadata.
// Read-only: nothing on the page is modified and no page code runs.
import type { ColorUse, PageAsset, PageAssetType, PageColor, PageFontFamily, PageFontFile, PageInfo, PageMeta, PageTypeStyle } from "../shared/types";
import { absolutizeUrl, extractCssUrls, isSameOrigin, parseSrcset } from "../shared/sanitization";
import { OWNED_ATTR } from "./dom-capture";
import { primaryFont } from "./style-summary";

const CSS_URL_PROPS = ["background-image", "mask-image", "-webkit-mask-image", "border-image-source", "list-style-image", "content"];
const COLOR_FN_RE = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi;

export function assetTypeFromUrl(url: string, fallback: PageAssetType): PageAssetType {
  const path = (url.split(/[?#]/)[0] ?? "").toLowerCase();
  if (path.endsWith(".svg")) return fallback === "icon" ? "icon" : "svg";
  if (/\.(woff2?|ttf|otf|eot)$/.test(path)) return "font";
  if (/\.(mp4|webm|mov|m4v|ogv|m3u8)$/.test(path)) return "video";
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(path)) return "audio";
  if (path.endsWith(".ico")) return "icon";
  if (/\.(png|jpe?g|gif|webp|avif|bmp|apng|jxl)$/.test(path)) return fallback === "icon" ? "icon" : "image";
  return fallback;
}

export function fileNameFromUrl(url: string, type: PageAssetType): string {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    if (last) return last;
    return `${u.hostname}-${type}`;
  } catch {
    return type;
  }
}

// ---------- fonts ----------

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");
export const fontKey = (family: string) => unquote(family).toLowerCase().replace(/[^a-z0-9]/g, "");

/** Parse one @font-face rule: family, weight, style and the first (preferred) src URL. */
export function parseFontFace(cssText: string, base: string): { family: string; file: PageFontFile } | null {
  const decl = (name: string) => new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]+)`, "i").exec(cssText)?.[1]?.trim();
  const family = decl("font-family");
  const src = decl("src") ?? "";
  const first = extractCssUrls(src)[0];
  if (!family || !first) return null;
  const url = absolutizeUrl(first, base);
  if (!/^https?:/i.test(url)) return null;
  const format = /format\(\s*["']?([\w-]+)/i.exec(src.slice(src.indexOf(first)))?.[1];
  return { family: unquote(family), file: { url, weight: decl("font-weight") ?? "400", style: decl("font-style") ?? "normal", ...(format ? { format } : {}) } };
}

// ---------- colors ----------

let colorCtx: OffscreenCanvasRenderingContext2D | null | undefined;
const colorCache = new Map<string, string | null>();

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");

/** Normalize any CSS color the browser resolved to #rrggbb[aa]; null for fully transparent. */
export function toHex(color: string): string | null {
  const c = color.trim();
  if (!c || c === "transparent" || c === "currentcolor" || c === "none") return null;
  const hit = colorCache.get(c);
  if (hit !== undefined) return hit;
  let r: number, g: number, b: number, a: number;
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(c);
  if (m) {
    r = Number(m[1]);
    g = Number(m[2]);
    b = Number(m[3]);
    a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  } else if (/^#[0-9a-f]{3,8}$/i.test(c)) {
    let h = c.slice(1);
    if (h.length <= 4) h = [...h].map((x) => x + x).join("");
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  } else {
    // oklch(), color(), lab() …: let the canvas resolve it to sRGB.
    if (colorCtx === undefined) {
      try {
        colorCtx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
      } catch {
        colorCtx = null;
      }
    }
    if (!colorCtx) {
      colorCache.set(c, null);
      return null;
    }
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = "rgba(0,0,0,0)";
    colorCtx.fillStyle = c;
    colorCtx.fillRect(0, 0, 1, 1);
    const d = colorCtx.getImageData(0, 0, 1, 1).data;
    [r, g, b, a] = [d[0]!, d[1]!, d[2]!, d[3]! / 255];
  }
  const out = a <= 0 ? null : `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a * 255) : ""}`;
  colorCache.set(c, out);
  return out;
}

// ---------- collection ----------

function rendered(el: Element): boolean {
  return el.getClientRects().length > 0;
}

function owned(el: Element): boolean {
  return !!el.closest(`[${OWNED_ATTR}]`);
}

function collectMeta(doc: Document): PageMeta {
  const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content?.trim() || undefined;
  const link = (sel: string) => {
    const l = doc.querySelector<HTMLLinkElement>(sel);
    return l?.href || undefined;
  };
  const social: Record<string, string> = {};
  for (const m of doc.querySelectorAll<HTMLMetaElement>('meta[property^="og:"], meta[name^="og:"], meta[name^="twitter:"], meta[property^="twitter:"]')) {
    const key = m.getAttribute("property") ?? m.getAttribute("name");
    if (key && m.content && !(key in social)) social[key] = m.content.trim();
  }
  return {
    title: doc.title,
    url: doc.location?.href ?? doc.URL,
    lang: doc.documentElement.lang || "",
    charset: doc.characterSet,
    description: meta('meta[name="description"]'),
    canonical: link('link[rel="canonical"]'),
    viewport: meta('meta[name="viewport"]'),
    themeColor: meta('meta[name="theme-color"]'),
    favicon: link('link[rel~="icon"]') ?? (doc.location ? new URL("/favicon.ico", doc.location.href).href : undefined),
    robots: meta('meta[name="robots"]'),
    author: meta('meta[name="author"]'),
    keywords: meta('meta[name="keywords"]'),
    generator: meta('meta[name="generator"]'),
    social,
    counts: {
      elements: doc.getElementsByTagName("*").length,
      images: doc.images.length,
      links: doc.links.length,
      stylesheets: doc.styleSheets.length,
      scripts: doc.scripts.length,
      iframes: doc.getElementsByTagName("iframe").length,
    },
  };
}

export function collectPageInfo(doc: Document = document): PageInfo {
  const started = performance.now();
  const win = doc.defaultView!;
  const pageUrl = doc.location?.href ?? doc.URL;

  // Resource Timing gives sizes (when Timing-Allow-Origin permits) and finds
  // assets that only scripts or stylesheets requested.
  const timings = (win.performance?.getEntriesByType?.("resource") ?? []) as PerformanceResourceTiming[];
  const sizes = new Map<string, number>();
  for (const t of timings) {
    const size = t.decodedBodySize || t.encodedBodySize || t.transferSize;
    if (size) sizes.set(t.name, size);
  }

  const assets = new Map<string, PageAsset>();
  const add = (raw: string | null | undefined, type: PageAssetType, source: string, base = pageUrl, dims?: { width: number; height: number }) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || /^(data|blob|javascript|about):/i.test(trimmed) || trimmed.startsWith("#")) return;
    const url = absolutizeUrl(trimmed, base);
    if (!/^https?:/i.test(url)) return;
    const existing = assets.get(url);
    if (existing) {
      if (!existing.source.split(", ").includes(source)) existing.source += `, ${source}`;
      if (dims && !existing.width && dims.width) Object.assign(existing, dims);
      return;
    }
    const t = assetTypeFromUrl(url, type);
    assets.set(url, {
      url,
      type: t,
      source,
      filename: fileNameFromUrl(url, t),
      sameOrigin: isSameOrigin(url, pageUrl),
      bytes: sizes.get(url),
      ...(dims && dims.width ? dims : {}),
    });
  };

  // Icons and social images declared in <head>.
  for (const l of doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"], link[rel="mask-icon"]'))
    add(l.getAttribute("href"), "icon", `link[rel=${l.rel}]`, l.baseURI);
  for (const l of doc.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"], link[rel="preload"][as="font"], link[rel="preload"][as="video"]')) {
    const as = l.getAttribute("as");
    add(l.getAttribute("href"), as === "font" ? "font" : as === "video" ? "video" : "image", "preload", l.baseURI);
    for (const c of parseSrcset(l.getAttribute("imagesrcset") ?? "")) add(c.url, "image", "preload", l.baseURI);
  }
  for (const m of doc.querySelectorAll<HTMLMetaElement>('meta[property="og:image"], meta[name="twitter:image"], meta[property="og:video"]'))
    add(m.content, m.getAttribute("property") === "og:video" ? "video" : "image", "meta", pageUrl);

  // Elements: media, inline SVG, computed CSS images; plus colors and type styles.
  const colors = new Map<string, { count: number; uses: Set<ColorUse> }>();
  const addColor = (value: string, use: ColorUse) => {
    const hex = toHex(value);
    if (!hex) return;
    const e = colors.get(hex) ?? { count: 0, uses: new Set<ColorUse>() };
    e.count++;
    e.uses.add(use);
    colors.set(hex, e);
  };
  const families = new Map<string, { count: number; weights: Set<string> }>();
  const typeStyles = new Map<string, PageTypeStyle>();
  const svgMarkup = new Map<string, PageAsset>();
  const serializer = new XMLSerializer();

  const root = doc.body ?? doc.documentElement;
  const elements = [doc.documentElement, ...(doc.body ? [doc.body] : []), ...Array.from(root.querySelectorAll("*"))];
  for (const el of elements) {
    if (owned(el)) continue;
    const base = el.baseURI || pageUrl;
    const tag = el.localName;
    if (el instanceof win.HTMLImageElement) {
      const dims = { width: el.naturalWidth, height: el.naturalHeight };
      add(el.currentSrc || el.getAttribute("src"), "image", "img", base, dims);
      add(el.getAttribute("src"), "image", "img", base);
      for (const c of parseSrcset(el.getAttribute("srcset") ?? "")) add(c.url, "image", "img srcset", base);
    } else if (tag === "source") {
      const parent = el.parentElement?.localName;
      const t: PageAssetType = parent === "video" ? "video" : parent === "audio" ? "audio" : "image";
      add(el.getAttribute("src"), t, `${parent ?? "media"} source`, base);
      for (const c of parseSrcset(el.getAttribute("srcset") ?? "")) add(c.url, "image", "picture source", base);
    } else if (el instanceof win.HTMLVideoElement) {
      add(el.currentSrc || el.getAttribute("src"), "video", "video", base, { width: el.videoWidth, height: el.videoHeight });
      add(el.getAttribute("poster"), "image", "video poster", base);
    } else if (el instanceof win.HTMLAudioElement) {
      add(el.currentSrc || el.getAttribute("src"), "audio", "audio", base);
    } else if (el instanceof win.HTMLInputElement && el.type === "image") {
      add(el.getAttribute("src"), "image", "input[type=image]", base);
    } else if (tag === "object") {
      add(el.getAttribute("data"), "other", "object", base);
    } else if (tag === "embed") {
      add(el.getAttribute("src"), "other", "embed", base);
    } else if (el.namespaceURI === "http://www.w3.org/2000/svg") {
      if (tag === "svg" && !el.parentElement?.closest("svg") && rendered(el)) {
        let markup = serializer.serializeToString(el);
        if (!/\sxmlns=/.test(markup.slice(0, markup.indexOf(">")))) markup = markup.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
        if (!svgMarkup.has(markup)) {
          const r = el.getBoundingClientRect();
          const label = el.getAttribute("aria-label") || el.closest("[aria-label]")?.getAttribute("aria-label") || el.id || el.getAttribute("class")?.split(/\s+/)[0] || "";
          svgMarkup.set(markup, {
            url: `inline-svg:${svgMarkup.size + 1}`,
            type: "svg",
            source: "inline svg",
            filename: `${label.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "inline"}-${svgMarkup.size + 1}.svg`,
            sameOrigin: true,
            width: Math.round(r.width),
            height: Math.round(r.height),
            bytes: markup.length,
            svg: markup,
          });
        }
      } else if (tag === "image" || tag === "use") {
        const href = el.getAttribute("href") ?? el.getAttribute("xlink:href");
        if (href && !href.startsWith("#")) add(href.split("#")[0], tag === "use" ? "svg" : "image", `svg ${tag}`, base);
      }
    }

    // Computed CSS images (all elements, including pseudo-elements).
    for (const pseudo of [null, "::before", "::after"] as const) {
      const cs = win.getComputedStyle(el, pseudo);
      if (pseudo && (cs.content === "none" || cs.content === "normal")) continue;
      for (const prop of CSS_URL_PROPS) {
        const v = cs.getPropertyValue(prop);
        if (v.includes("url(")) for (const u of extractCssUrls(v)) add(u, "image", prop, base);
      }
    }

    if (!rendered(el)) continue;
    const cs = win.getComputedStyle(el);
    const isSvgShape = el.namespaceURI === "http://www.w3.org/2000/svg";
    if (!isSvgShape) {
      addColor(cs.backgroundColor, "background");
      if (cs.backgroundImage.includes("gradient")) for (const m of cs.backgroundImage.matchAll(COLOR_FN_RE)) addColor(m[0], "gradient");
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        if (parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 && cs.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none") {
          addColor(cs.getPropertyValue(`border-${side.toLowerCase()}-color`), "border");
          break;
        }
      }
      if (cs.boxShadow !== "none") for (const m of cs.boxShadow.matchAll(COLOR_FN_RE)) addColor(m[0], "shadow");
    } else {
      if (cs.fill && !cs.fill.startsWith("url(")) addColor(cs.fill, "fill");
      if (cs.stroke && cs.stroke !== "none" && !cs.stroke.startsWith("url(")) addColor(cs.stroke, "stroke");
    }

    // Text: only elements with their own visible text.
    let text = "";
    for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent ?? "";
    text = text.replace(/\s+/g, " ").trim();
    if (!text || isSvgShape) continue;
    addColor(cs.color, "text");
    const family = primaryFont(cs.fontFamily);
    const f = families.get(family) ?? { count: 0, weights: new Set<string>() };
    f.count++;
    f.weights.add(cs.fontWeight);
    families.set(family, f);
    const key = [family, cs.fontSize, cs.fontWeight, cs.lineHeight, cs.letterSpacing].join("|");
    const ts = typeStyles.get(key);
    if (ts) {
      ts.count++;
      if (!ts.tags.includes(tag) && ts.tags.length < 6) ts.tags.push(tag);
    } else {
      typeStyles.set(key, {
        family,
        size: cs.fontSize,
        weight: cs.fontWeight,
        lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing,
        count: 1,
        tags: [tag],
        sample: text.slice(0, 60),
      });
    }
  }

  // Every url() in readable stylesheets (other breakpoints/states) and @font-face sources.
  const fontFiles = new Map<string, PageFontFile[]>();
  // Rule kinds are identified by shape, not instanceof, so one unknown rule type never skips a sheet.
  const walk = (rules: CSSRuleList, base: string) => {
    for (const rule of Array.from(rules)) {
      try {
        if ("styleSheet" in rule && "href" in rule) {
          const sheet = (rule as CSSImportRule).styleSheet;
          if (sheet) walk(sheet.cssRules, sheet.href ?? base);
        } else if (/^\s*@font-face\b/i.test(rule.cssText)) {
          for (const u of extractCssUrls(rule.cssText)) add(u, "font", "@font-face", base);
          const face = parseFontFace(rule.cssText, base);
          if (face) {
            const list = fontFiles.get(fontKey(face.family)) ?? [];
            if (!list.some((f) => f.url === face.file.url)) list.push(face.file);
            fontFiles.set(fontKey(face.family), list);
          }
        } else if ("selectorText" in rule) {
          // Style rules also expose cssRules (CSS nesting): read their own declarations, then nested rules.
          const style = (rule as CSSStyleRule).style.cssText;
          if (style.includes("url(")) for (const u of extractCssUrls(style)) add(u, "image", "stylesheet", base);
          const nested = (rule as CSSStyleRule).cssRules;
          if (nested?.length) walk(nested, base);
        } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
          walk((rule as CSSGroupingRule).cssRules, base);
        } else if (rule.cssText.includes("url(")) {
          for (const u of extractCssUrls(rule.cssText)) add(u, "image", "stylesheet", base);
        }
      } catch {
        /* cross-origin @import or unreadable rule */
      }
    }
  };
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      walk(sheet.cssRules, sheet.href ?? pageUrl);
    } catch {
      /* cross-origin stylesheet without CORS: covered by computed styles and Resource Timing */
    }
  }

  // Anything else the page loaded that looks like media or a font.
  for (const t of timings) {
    const type = assetTypeFromUrl(t.name, "other");
    if (type !== "other") add(t.name, type, "network");
    else if (t.initiatorType === "img" || t.initiatorType === "image") add(t.name, "image", "network");
    else if (t.initiatorType === "video" || t.initiatorType === "audio") add(t.name, t.initiatorType, "network");
  }

  const webFonts = new Set<string>();
  try {
    doc.fonts?.forEach((f) => {
      if (f.status === "loaded") webFonts.add(f.family.replace(/^["']|["']$/g, ""));
    });
  } catch {
    /* FontFaceSet unavailable */
  }

  const colorList: PageColor[] = [...colors.entries()]
    .map(([hex, v]) => ({ hex, count: v.count, uses: [...v.uses] }))
    .sort((a, b) => b.count - a.count);
  const fontAssets = [...assets.values()].filter((a) => a.type === "font");
  const filesFor = (family: string): PageFontFile[] => {
    const key = fontKey(family);
    const declared = fontFiles.get(key);
    if (declared?.length) return declared;
    // Unreadable (cross-origin) stylesheet: match loaded font files by name.
    if (key.length < 3) return [];
    return fontAssets.filter((a) => fontKey(a.filename).includes(key)).map((a) => ({ url: a.url, weight: "", style: "" }));
  };
  const familyList: PageFontFamily[] = [...families.entries()]
    .map(([family, v]) => ({
      family,
      count: v.count,
      weights: [...v.weights].sort((a, b) => Number(a) - Number(b)),
      webFont: webFonts.has(family),
      files: filesFor(family),
    }))
    .sort((a, b) => b.count - a.count);
  const styleList = [...typeStyles.values()].sort((a, b) => parseFloat(b.size) - parseFloat(a.size) || Number(b.weight) - Number(a.weight) || b.count - a.count);

  return {
    meta: collectMeta(doc),
    assets: [...assets.values(), ...svgMarkup.values()],
    colors: colorList,
    typography: { families: familyList, styles: styleList },
    collectedAt: new Date().toISOString(),
    ms: Math.round(performance.now() - started),
  };
}
