// Script references and observable behavior. Never executes or reads
// inline script content; only metadata is recorded.
import type { ObservedBehavior, ScriptReference } from "../shared/types";
import { isSameOrigin } from "../shared/sanitization";
import { describeElement, type NodePair } from "./dom-capture";

const MAX_PAGE_SCRIPTS = 200;

export function collectScripts(doc: Document, inside: HTMLScriptElement[], pageUrl: string): ScriptReference[] {
  const insideSet = new Set(inside);
  const out: ScriptReference[] = [];
  const all = Array.from(doc.scripts).slice(0, MAX_PAGE_SCRIPTS);
  for (const s of all) {
    const src = s.getAttribute("src");
    const type = s.getAttribute("type") ?? undefined;
    const isData = !!type && !/^(module|text\/javascript|application\/javascript|)$/i.test(type);
    if (src) {
      const url = s.src;
      const same = isSameOrigin(url, pageUrl);
      out.push({
        url,
        inline: false,
        type,
        async: s.async || undefined,
        defer: s.defer || undefined,
        noModule: s.noModule || undefined,
        integrity: s.integrity || undefined,
        sameOrigin: same,
        insideCapture: insideSet.has(s),
        accessible: same,
        note: same
          ? "Same-origin reference. May be downloaded as a reference copy if you select it."
          : "Cross-origin reference. Bytes are only readable if the server allows CORS.",
      });
    } else {
      out.push({
        inline: true,
        type,
        insideCapture: insideSet.has(s),
        inlineLength: s.textContent?.length ?? 0,
        accessible: false,
        note: isData
          ? `Inline data block (${type}); content not captured.`
          : "Inline script content is not captured (it may embed configuration or private data).",
      });
    }
  }
  return out;
}

/** Record behavior that is observable from the DOM, without instrumenting the page. */
export function observeBehavior(pairs: NodePair[]): ObservedBehavior[] {
  const out: ObservedBehavior[] = [];
  let links = 0;
  for (const { orig } of pairs) {
    const target = describeElement(orig);
    const tag = orig.localName;
    if (tag === "a" && orig.hasAttribute("href")) {
      if (links++ < 25)
        out.push({ kind: "link", target, description: `Link to ${(orig as HTMLAnchorElement).href}` });
    } else if (tag === "button" || orig.getAttribute("role") === "button") {
      const label = (orig.getAttribute("aria-label") ?? orig.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
      out.push({ kind: "button", target, description: `Button "${label}"` });
      if (/close|dismiss|hide/i.test(label)) out.push({ kind: "dismiss", target, description: `Dismiss control "${label}"` });
    } else if (tag === "form") {
      const f = orig as HTMLFormElement;
      out.push({ kind: "form", target, description: `Form (${f.method || "get"} ${f.action}). Submission is not reproduced.` });
    } else if (tag === "input" || tag === "select" || tag === "textarea") {
      out.push({ kind: "form-control", target, description: `${tag}${orig.getAttribute("type") ? `[type=${orig.getAttribute("type")}]` : ""} named "${orig.getAttribute("name") ?? ""}"` });
    } else if (tag === "details") {
      out.push({ kind: "disclosure", target, description: "Native <details>/<summary> disclosure (works without JavaScript)." });
    } else if (tag === "dialog") {
      out.push({ kind: "dialog", target, description: "<dialog> element (open/close requires script)." });
    }
    if (orig.hasAttribute("aria-expanded")) {
      const controls = orig.getAttribute("aria-controls") ?? undefined;
      out.push({
        kind: "disclosure",
        target,
        controls,
        description: `Toggle with aria-expanded="${orig.getAttribute("aria-expanded")}"${controls ? ` controlling #${controls}` : ""}.`,
      });
    }
    if (orig.getAttribute("role") === "tab") {
      out.push({ kind: "tabs", target, controls: orig.getAttribute("aria-controls") ?? undefined, description: "ARIA tab." });
    }
  }
  if (links > 25) out.push({ kind: "link", target: "", description: `…and ${links - 25} more link(s).` });
  return out;
}
