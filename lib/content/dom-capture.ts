// HTML capture: selector generation, cloning, sanitization and serialization.
import type { CaptureSettings, ObservedBehavior } from "../shared/types";
import {
  URL_ATTRIBUTES,
  absolutizeCssUrls,
  absolutizeSrcset,
  absolutizeUrl,
  isEventHandlerAttribute,
  isJavascriptUrl,
} from "../shared/sanitization";

/** HTML element of the given tag, in any document (`instanceof` only knows this one's). */
export function isTag<K extends keyof HTMLElementTagNameMap>(el: Element, tag: K): el is HTMLElementTagNameMap[K] {
  return el.localName === tag && isHtml(el);
}

export function isHtml(el: Element | null): el is HTMLElement {
  return el?.namespaceURI === "http://www.w3.org/1999/xhtml";
}

export const OWNED_ATTR = "data-wec-owned";

export interface NodePair {
  orig: Element;
  clone: Element;
  role: "ancestor" | "selected" | "descendant";
}

export interface DomCaptureResult {
  /** Outermost exported clone (selected element, or outermost ancestor wrapper). */
  outerClone: Element;
  pairs: NodePair[];
  /** Index in `pairs` of the selected element. */
  selectedIndex: number;
  behavior: ObservedBehavior[];
  limitations: string[];
  warnings: string[];
  scriptsInside: HTMLScriptElement[];
  nodeCount: number;
}

export class CaptureError extends Error {}

/** CSS.escape with a fallback for environments that lack it (jsdom). */
export function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/^-?\d|[^a-zA-Z0-9_\u00a0-\uffff-]/g, (c, offset: number) =>
    /\d/.test(c) && offset === 0 ? `\\3${c} ` : `\\${c}`,
  );
}

export function describeElement(el: Element): string {
  let s = el.tagName.toLowerCase();
  if (el.id) s += `#${el.id}`;
  const classes = Array.from(el.classList).filter((c) => !c.startsWith("wec-")).slice(0, 2);
  if (classes.length) s += `.${classes.join(".")}`;
  return s;
}

function countMatches(doc: Document, selector: string): number {
  try {
    return doc.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

/**
 * Build a selector for an element: unique ID, then tag+classes, then an
 * nth-of-type path. The result is validated against the document and the
 * match count is reported (it may be > 1).
 */
export function buildSelector(el: Element): { selector: string; matchCount: number } {
  const doc = el.ownerDocument;
  const tag = el.tagName.toLowerCase();
  if (el.id) {
    const s = `#${cssEscape(el.id)}`;
    if (countMatches(doc, s) === 1) return { selector: s, matchCount: 1 };
  }
  const classes = Array.from(el.classList)
    .filter((c) => !c.startsWith("wec-"))
    .slice(0, 3);
  if (classes.length) {
    const s = `${tag}${classes.map((c) => `.${cssEscape(c)}`).join("")}`;
    if (countMatches(doc, s) === 1) return { selector: s, matchCount: 1 };
  }
  const segments: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== doc.documentElement) {
    const t = cur.tagName.toLowerCase();
    if (cur !== el && cur.id && countMatches(doc, `#${cssEscape(cur.id)}`) === 1) {
      segments.unshift(`#${cssEscape(cur.id)}`);
      break;
    }
    if (t === "body") {
      segments.unshift("body");
      break;
    }
    const parent: Element | null = cur.parentElement;
    let seg = t;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (same.length > 1) seg += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    segments.unshift(seg);
    cur = parent;
  }
  const selector = segments.join(" > ");
  return { selector, matchCount: countMatches(doc, selector) };
}

/** Walk original and clone element trees in lockstep. */
function pairTrees(orig: Element, clone: Element, out: NodePair[], role: NodePair["role"]): void {
  out.push({ orig, clone, role });
  const oc = orig.children;
  const cc = clone.children;
  const n = Math.min(oc.length, cc.length);
  for (let i = 0; i < n; i++) pairTrees(oc[i]!, cc[i]!, out, "descendant");
}

const VALUE_INPUT_TYPES_ALWAYS_KEEP = new Set(["button", "submit", "reset", "image", "checkbox", "radio", "color", "range"]);

function sanitizeAttributes(
  orig: Element,
  clone: Element,
  settings: CaptureSettings,
  behavior: ObservedBehavior[],
): void {
  const base = orig.baseURI || orig.ownerDocument.URL;
  for (const attr of Array.from(clone.attributes)) {
    const name = attr.name.toLowerCase();
    const value = attr.value;
    if (name.startsWith("data-wec-") || name === "nonce") {
      clone.removeAttribute(attr.name);
    } else if (isEventHandlerAttribute(name)) {
      behavior.push({
        kind: "inline-handler",
        target: describeElement(orig),
        description: `Inline ${name} handler (${value.length} chars) was reported but removed and not executed.`,
      });
      clone.removeAttribute(attr.name);
    } else if (URL_ATTRIBUTES.includes(name)) {
      if (isJavascriptUrl(value)) {
        behavior.push({
          kind: "javascript-url",
          target: describeElement(orig),
          description: `${name}="javascript:…" was removed from the export.`,
        });
        clone.setAttribute(attr.name, name === "href" ? "#" : "");
      } else {
        clone.setAttribute(attr.name, absolutizeUrl(value, base));
      }
    } else if (name === "srcset" || name === "imagesrcset") {
      clone.setAttribute(attr.name, absolutizeSrcset(value, base));
    } else if (name === "style") {
      clone.setAttribute("style", absolutizeCssUrls(value, base));
    }
  }

  // Lazy-loaded images: keep the URL the browser actually resolved.
  if (isTag(orig, "img") && orig.currentSrc && !clone.getAttribute("src")) {
    clone.setAttribute("src", orig.currentSrc);
  }

  // Form values: never copy passwords; other values are opt-in.
  if (isTag(orig, "input")) {
    const type = (orig.type || "text").toLowerCase();
    if (type === "password") {
      clone.removeAttribute("value");
    } else if (type === "hidden") {
      // Hidden inputs frequently carry CSRF/session tokens.
      if (settings.includeFormValues) clone.setAttribute("value", orig.value);
      else clone.removeAttribute("value");
    } else if (!VALUE_INPUT_TYPES_ALWAYS_KEEP.has(type)) {
      if (settings.includeFormValues && orig.value) clone.setAttribute("value", orig.value);
      else clone.removeAttribute("value");
    }
  } else if (isTag(orig, "textarea")) {
    clone.textContent = settings.includeFormValues ? orig.value : "";
  } else if (isTag(orig, "select") && settings.includeFormValues) {
    Array.from((clone as HTMLSelectElement).options).forEach((o, i) => {
      o.toggleAttribute("selected", orig.options[i]?.selected ?? false);
    });
  }
}

function captureShadowRoot(orig: Element, clone: Element, limitations: string[]): void {
  const sr = orig.shadowRoot;
  if (!sr) return;
  const tpl = clone.ownerDocument.createElement("template");
  tpl.setAttribute("shadowrootmode", "open");
  let html = "";
  try {
    for (const sheet of sr.adoptedStyleSheets ?? []) {
      html += `<style>${Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join("\n")}</style>`;
    }
  } catch {
    limitations.push(`Some adopted stylesheets in the shadow root of <${orig.tagName.toLowerCase()}> were not readable.`);
  }
  html += sr.innerHTML;
  // Parse inertly into the template, then strip scripts/handlers.
  tpl.innerHTML = html;
  tpl.content.querySelectorAll("script").forEach((s) => s.remove());
  tpl.content.querySelectorAll("*").forEach((el) => {
    for (const a of Array.from(el.attributes)) if (isEventHandlerAttribute(a.name)) el.removeAttribute(a.name);
  });
  clone.insertBefore(tpl, clone.firstChild);
}

/**
 * Clone and sanitize the selected element (plus optional ancestor context).
 * Styling classes are added later by style capture; serialization happens
 * after all passes via `serialize()`.
 */
export function captureDom(selected: Element, settings: CaptureSettings): DomCaptureResult {
  const limitations: string[] = [];
  const warnings: string[] = [];
  const behavior: ObservedBehavior[] = [];

  const nodeCount = selected.getElementsByTagName("*").length + 1;
  if (nodeCount > settings.limits.maxNodes) {
    throw new CaptureError(
      `The selected element contains ${nodeCount} elements, above the limit of ${settings.limits.maxNodes}. Select a smaller element.`,
    );
  }

  const selectedClone = selected.cloneNode(true) as Element;
  const descendantPairs: NodePair[] = [];
  pairTrees(selected, selectedClone, descendantPairs, "selected");

  // Optional ancestor context (closest first while walking, outermost first in output).
  const ancestorPairs: NodePair[] = [];
  let outerClone: Element = selectedClone;
  if (settings.htmlMode === "contextual" && settings.contextLevels > 0) {
    let cur = selected.parentElement;
    for (let i = 0; i < settings.contextLevels && cur && cur.tagName !== "BODY" && cur.tagName !== "HTML"; i++) {
      const wrapper = cur.cloneNode(false) as Element;
      wrapper.appendChild(outerClone);
      outerClone = wrapper;
      ancestorPairs.unshift({ orig: cur, clone: wrapper, role: "ancestor" });
      cur = cur.parentElement;
    }
  }
  const pairs = [...ancestorPairs, ...descendantPairs];
  const selectedIndex = ancestorPairs.length;

  const scriptsInside: HTMLScriptElement[] = [];
  const toRemove: Element[] = [];
  const canvasReplacements: { clone: Element; dataUrl: string }[] = [];
  let shadowHosts = 0;
  let iframes = 0;
  let taintedCanvases = 0;
  let videoPosters = 0;
  let taintedVideos = 0;

  for (const { orig, clone } of pairs) {
    sanitizeAttributes(orig, clone, settings, behavior);
    const tag = orig.tagName.toLowerCase();
    if (orig.hasAttribute(OWNED_ATTR)) toRemove.push(clone);
    else if (tag === "script") {
      scriptsInside.push(orig as HTMLScriptElement);
      toRemove.push(clone);
    } else if (tag === "noscript") toRemove.push(clone);
    else if (tag === "iframe" || tag === "frame") iframes++;
    else if (tag === "canvas") {
      try {
        const dataUrl = (orig as HTMLCanvasElement).toDataURL("image/png");
        if (dataUrl.length < 4_000_000 && dataUrl.startsWith("data:image/png")) canvasReplacements.push({ clone, dataUrl });
      } catch {
        taintedCanvases++;
      }
    }
    if (isTag(orig, "video") && !orig.getAttribute("poster") && orig.readyState >= 2 && orig.videoWidth > 0) {
      // Script-driven videos often rest on a frame (e.g. the end of an intro
      // animation). Preserve what was visible as a poster image.
      const poster = videoFramePoster(orig);
      if (poster) {
        clone.setAttribute("poster", poster);
        videoPosters++;
      } else taintedVideos++;
    }
    if (orig.shadowRoot) {
      shadowHosts++;
      if (settings.captureShadowDom) captureShadowRoot(orig, clone, limitations);
    } else if (orig.tagName.includes("-") && customElements?.get(orig.tagName.toLowerCase())) {
      // Custom element without an open shadow root may use a closed one.
      limitations.push(
        `<${tag}> is a custom element; if it uses a closed shadow root its internals cannot be inspected.`,
      );
    }
  }

  for (const el of toRemove) el.remove();
  for (const { clone, dataUrl } of canvasReplacements) {
    clone.setAttribute("data-wec-canvas-snapshot", dataUrl);
  }

  if (scriptsInside.length)
    limitations.push(`${scriptsInside.length} <script> element(s) inside the selection were not included in the HTML.`);
  if (shadowHosts)
    limitations.push(
      settings.captureShadowDom
        ? `${shadowHosts} open shadow root(s) were serialized as declarative shadow DOM; generated CSS does not pierce shadow boundaries.`
        : `${shadowHosts} open shadow root(s) were not captured (enable "Capture shadow DOM").`,
    );
  if (iframes)
    limitations.push(
      `${iframes} iframe(s) were kept as references only. Frame contents (especially cross-origin) are not captured.`,
    );
  if (canvasReplacements.length)
    limitations.push(`${canvasReplacements.length} canvas element(s) were exported as static PNG snapshots.`);
  if (videoPosters)
    limitations.push(
      `${videoPosters} video(s) received a poster image of the frame visible at capture time; their script-driven playback (autoplay/scroll triggers) is not reproduced.`,
    );
  if (taintedVideos)
    limitations.push(`${taintedVideos} video(s) are cross-origin; the visible frame could not be preserved as a poster.`);
  if (taintedCanvases)
    limitations.push(`${taintedCanvases} canvas element(s) are cross-origin tainted; their pixels could not be captured.`);

  return { outerClone, pairs, selectedIndex, behavior, limitations, warnings, scriptsInside, nodeCount };
}

/** Snapshot the currently displayed video frame as a JPEG data URL (null if tainted). */
function videoFramePoster(video: HTMLVideoElement): string | null {
  try {
    const scale = Math.min(1, 1920 / video.videoWidth);
    const canvas = video.ownerDocument.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    return url.startsWith("data:image/jpeg") && url.length < 3_000_000 ? url : null;
  } catch {
    return null; // cross-origin video taints the canvas
  }
}

/** Final serialization pass (after style classes have been assigned). */
export function serialize(outerClone: Element): string {
  // Replace canvases with static image snapshots, preserving attributes.
  outerClone.querySelectorAll("[data-wec-canvas-snapshot]").forEach((canvas) => {
    const img = canvas.ownerDocument.createElement("img");
    for (const a of Array.from(canvas.attributes)) if (a.name !== "data-wec-canvas-snapshot") img.setAttribute(a.name, a.value);
    img.setAttribute("src", canvas.getAttribute("data-wec-canvas-snapshot")!);
    img.setAttribute("alt", canvas.getAttribute("aria-label") ?? "Canvas snapshot");
    canvas.replaceWith(img);
  });
  return outerClone.outerHTML;
}
