// Pure helpers for treating page content as untrusted input.

/** Attributes whose values are URLs that should be absolutized. */
export const URL_ATTRIBUTES = ["src", "href", "poster", "action", "formaction", "data", "xlink:href", "background"];

/** Attributes that must never be exported (inspector-owned or dangerous). */
export function isEventHandlerAttribute(name: string): boolean {
  return /^on[a-z]+$/i.test(name);
}

export function isJavascriptUrl(value: string): boolean {
  // Strip whitespace/control characters the URL parser would ignore.
  // eslint-disable-next-line no-control-regex
  return /^javascript:/i.test(value.replace(/[\u0000-\u0020]/g, ""));
}

/** Resolve a possibly relative URL. Returns the input on failure. */
export function absolutizeUrl(value: string, base: string): string {
  const v = value.trim();
  if (!v || v.startsWith("#") || /^(data|blob|about|mailto|tel):/i.test(v) || isJavascriptUrl(v)) return v;
  try {
    return new URL(v, base).href;
  } catch {
    return v;
  }
}

/** Absolutize every candidate in a srcset attribute. */
export function absolutizeSrcset(srcset: string, base: string): string {
  return parseSrcset(srcset)
    .map((c) => [absolutizeUrl(c.url, base), c.descriptor].filter(Boolean).join(" "))
    .join(", ");
}

export function parseSrcset(srcset: string): { url: string; descriptor: string }[] {
  // Follows the HTML srcset parsing outline: URL runs until whitespace; a
  // trailing comma on the URL ends the candidate; otherwise descriptors run
  // until the next comma.
  const out: { url: string; descriptor: string }[] = [];
  let i = 0;
  const s = srcset;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i]!)) i++;
    if (i >= s.length) break;
    let url = "";
    while (i < s.length && !/\s/.test(s[i]!)) url += s[i++];
    let descriptor = "";
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
    } else {
      while (i < s.length && s[i] !== ",") descriptor += s[i++];
    }
    if (url) out.push({ url, descriptor: descriptor.trim() });
  }
  return out;
}

const CSS_URL_RE = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/gi;

/** Extract url(...) references from a CSS value or block of CSS text. */
export function extractCssUrls(css: string): string[] {
  const urls: string[] = [];
  for (const m of css.matchAll(CSS_URL_RE)) {
    if (m[2] && !m[2].startsWith("data:")) urls.push(m[2]);
  }
  return urls;
}

/** Rewrite url(...) references in CSS text relative to a base URL. */
export function absolutizeCssUrls(css: string, base: string): string {
  return css.replace(CSS_URL_RE, (_all, _q: string, url: string) => `url("${absolutizeUrl(url, base)}")`);
}

/** Produce a safe file name segment (no path traversal, limited charset). */
export function safeFileName(input: string, fallback = "file"): string {
  const cleaned = input
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .replace(/\.{2,}/g, ".")
    .slice(0, 80);
  return cleaned || fallback;
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "font/woff2": "woff2",
  "font/woff": "woff",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "application/font-woff": "woff",
  "application/font-woff2": "woff2",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "text/javascript": "js",
  "application/javascript": "js",
  "text/css": "css",
};

export function extensionForMime(mime: string): string | undefined {
  return MIME_EXT[mime.split(";")[0]!.trim().toLowerCase()];
}

/** Build a collision-free asset file name from a URL and MIME type. */
export function assetFileName(url: string, mime: string | undefined, used: Set<string>, index: number): string {
  let base = `asset-${index + 1}`;
  let ext = mime ? extensionForMime(mime) : undefined;
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    const m = /^(.*?)(?:\.([a-z0-9]{2,5}))?$/i.exec(last);
    if (m?.[1]) base = safeFileName(m[1], base);
    if (!ext && m?.[2]) ext = m[2].toLowerCase();
  } catch {
    // keep defaults
  }
  ext = ext ?? "bin";
  let name = `${base}.${ext}`;
  let n = 2;
  while (used.has(name.toLowerCase())) name = `${base}-${n++}.${ext}`;
  used.add(name.toLowerCase());
  return name;
}

export function isSameOrigin(url: string, pageUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

/** Escape text for safe inclusion in HTML text or attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Escape text for inclusion in a CSS or JS block comment. */
export function escapeComment(text: string): string {
  return text.replace(/\*\//g, "* /").replace(/[\r\n]+/g, " ");
}

/** Pages where extensions cannot (and must not) inject scripts. */
export function restrictedPageReason(url: string | undefined): string | null {
  if (!url) return "This tab has no accessible URL.";
  if (/^(chrome|edge|brave|opera|vivaldi|about|devtools|chrome-extension|chrome-search|view-source):/i.test(url))
    return "Browser internal and extension pages cannot be inspected.";
  if (/^https?:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)/i.test(url))
    return "Extension stores block extensions from running on their pages.";
  if (/^file:/i.test(url)) return null; // allowed if the user enabled file access
  if (!/^https?:/i.test(url)) return "Only http(s) and file pages can be inspected.";
  return null;
}

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}
