// Asset discovery and (content-script side) fetching.
import type { AssetFetchResult, AssetType, CapturedAsset, SourceRule } from "../shared/types";
import { absolutizeUrl, extractCssUrls, isSameOrigin, parseSrcset } from "../shared/sanitization";
import type { NodePair } from "./dom-capture";

const CSS_URL_PROPS = ["background-image", "mask-image", "-webkit-mask-image", "border-image-source", "list-style-image", "content"];

function typeFromUrl(url: string, fallback: AssetType): AssetType {
  const path = (url.split(/[?#]/)[0] ?? "").toLowerCase();
  if (path.endsWith(".svg")) return "svg";
  if (/\.(woff2?|ttf|otf|eot)$/.test(path)) return "font";
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(path)) return "video";
  if (/\.(mp3|wav|ogg|m4a|aac)$/.test(path)) return "audio";
  if (/\.(png|jpe?g|gif|webp|avif|ico|bmp)$/.test(path)) return "image";
  return fallback;
}

export function discoverAssets(
  pairs: NodePair[],
  fontFaces: string[],
  sourceRules: SourceRule[],
  pageUrl: string,
  maxAssets: number,
): { assets: CapturedAsset[]; warnings: string[] } {
  const byUrl = new Map<string, CapturedAsset>();
  const warnings: string[] = [];
  let truncated = false;
  let inlineSvgs = 0;

  const add = (rawUrl: string | null | undefined, type: AssetType, source: string, selected: boolean, base = pageUrl) => {
    if (!rawUrl) return;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("#") || trimmed.startsWith("blob:")) return;
    const url = absolutizeUrl(trimmed, base);
    if (!/^https?:/i.test(url)) return;
    const existing = byUrl.get(url);
    if (existing) {
      if (!existing.source.includes(source)) existing.source += `, ${source}`;
      existing.selected ||= selected;
      return;
    }
    if (byUrl.size >= maxAssets) {
      truncated = true;
      return;
    }
    byUrl.set(url, {
      id: `a${byUrl.size + 1}`,
      url,
      type: typeFromUrl(url, type),
      source,
      sameOrigin: isSameOrigin(url, pageUrl),
      selected,
      downloaded: false,
    });
  };

  const win = pairs[0]?.orig.ownerDocument.defaultView;
  for (const { orig } of pairs) {
    const tag = orig.localName;
    const base = orig.baseURI || pageUrl;
    if (orig instanceof HTMLImageElement) {
      add(orig.currentSrc || orig.getAttribute("src"), "image", "img[src]", true, base);
      add(orig.getAttribute("src"), "image", "img[src]", false, base);
      for (const c of parseSrcset(orig.getAttribute("srcset") ?? "")) add(c.url, "image", "img[srcset]", false, base);
    } else if (tag === "source") {
      const parentTag = orig.parentElement?.localName;
      const t: AssetType = parentTag === "video" ? "video" : parentTag === "audio" ? "audio" : "image";
      add(orig.getAttribute("src"), t, `${parentTag ?? "media"} > source`, t !== "image", base);
      for (const c of parseSrcset(orig.getAttribute("srcset") ?? "")) add(c.url, "image", "picture > source[srcset]", false, base);
    } else if (orig instanceof HTMLVideoElement) {
      add(orig.currentSrc || orig.getAttribute("src"), "video", "video[src]", true, base);
      add(orig.getAttribute("poster"), "image", "video[poster]", true, base);
    } else if (orig instanceof HTMLAudioElement) {
      add(orig.currentSrc || orig.getAttribute("src"), "audio", "audio[src]", true, base);
    } else if (tag === "svg" && orig.namespaceURI === "http://www.w3.org/2000/svg" && !orig.parentElement?.closest("svg")) {
      inlineSvgs++;
    } else if ((tag === "image" || tag === "use") && orig.namespaceURI === "http://www.w3.org/2000/svg") {
      const href = orig.getAttribute("href") ?? orig.getAttribute("xlink:href");
      if (href && !href.startsWith("#")) add(href.split("#")[0], tag === "use" ? "svg" : "image", `svg <${tag}>`, true, base);
    } else if (orig instanceof HTMLInputElement && orig.type === "image") {
      add(orig.getAttribute("src"), "image", "input[type=image]", true, base);
    } else if (tag === "object") {
      add(orig.getAttribute("data"), "other", "object[data]", true, base);
    } else if (tag === "embed") {
      add(orig.getAttribute("src"), "other", "embed[src]", true, base);
    }

    if (win) {
      for (const pseudo of [null, "::before", "::after"] as const) {
        const cs = win.getComputedStyle(orig, pseudo);
        for (const prop of CSS_URL_PROPS) {
          const v = cs.getPropertyValue(prop);
          if (v && v.includes("url(")) for (const u of extractCssUrls(v)) add(u, "image", pseudo ? `${prop} (${pseudo})` : prop, true, base);
        }
      }
    }
  }

  // Fonts from accessible @font-face rules: select the first src of each rule.
  for (const text of fontFaces) {
    extractCssUrls(text).forEach((u, i) => add(u, "font", "@font-face", i === 0));
  }
  // Responsive variants referenced by matching source rules (not selected by default).
  for (const rule of sourceRules) for (const u of extractCssUrls(rule.cssText)) add(u, "image", "source CSS", false);

  const assets = [...byUrl.values()];
  if (inlineSvgs)
    assets.push({
      id: "inline-svg",
      url: `inline:${inlineSvgs} inline SVG element(s)`,
      type: "svg",
      source: "inline <svg>",
      sameOrigin: true,
      selected: false,
      downloaded: false,
      warning: "Inline SVG markup is embedded directly in index.html.",
    });
  if (truncated) warnings.push(`Asset discovery stopped at ${maxAssets} assets (maxAssets).`);
  return { assets, warnings };
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/**
 * Fetch an asset with the page's own access rights (same-origin, or
 * cross-origin when the server sends CORS headers). Never bypasses CORS.
 */
export async function fetchAsset(url: string, maxBytes: number): Promise<AssetFetchResult> {
  if (!/^https?:/i.test(url)) return { ok: false, url, reason: "Only http(s) URLs can be downloaded." };
  try {
    const res = await fetch(url, { credentials: "same-origin", mode: "cors", redirect: "follow", cache: "force-cache" });
    if (!res.ok) return { ok: false, url, reason: `HTTP ${res.status}` };
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) return { ok: false, url, reason: `Too large (${declared} bytes > ${maxBytes})` };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) return { ok: false, url, reason: `Too large (${buf.byteLength} bytes > ${maxBytes})` };
    const mimeType = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
    return { ok: true, url, mimeType, size: buf.byteLength, base64: toBase64(buf) };
  } catch (e) {
    return {
      ok: false,
      url,
      reason: `Blocked or unreachable (likely cross-origin without CORS): ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
