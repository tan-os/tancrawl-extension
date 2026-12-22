// Scroll to an element named by a report and outline it for a moment.
import { OWNED_ATTR } from "./dom-capture";

const SHOWN_MS = 3000;
let current: { box: HTMLElement; stop: () => void } | null = null;

export function findElement(doc: Document, selector: string): Element | null {
  try {
    const el = doc.querySelector(selector);
    return el?.closest(`[${OWNED_ATTR}]`) ? null : el;
  } catch {
    return null; // not a valid selector
  }
}

export function highlight(el: Element): void {
  current?.stop();
  const doc = el.ownerDocument;
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  const box = doc.createElement("div");
  box.setAttribute(OWNED_ATTR, "");
  Object.assign(box.style, {
    all: "initial", position: "fixed", zIndex: "2147483646", pointerEvents: "none", boxSizing: "border-box",
    border: "3px solid #ea580c", borderRadius: "4px", background: "rgba(234, 88, 12, .15)",
  });
  const place = () => {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
  };
  place();
  doc.documentElement.append(box);
  addEventListener("scroll", place, true);
  addEventListener("resize", place, true);
  const timer = setTimeout(() => current?.stop(), SHOWN_MS);
  current = {
    box,
    stop: () => {
      clearTimeout(timer);
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place, true);
      box.remove();
      current = null;
    },
  };
}
