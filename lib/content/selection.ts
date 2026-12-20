// Hit testing and hierarchy navigation for the picker.
import { OWNED_ATTR } from "./dom-capture";

/**
 * Find the page element under a point, ignoring every extension-owned host
 * (overlay, floating panel). Optionally descends into open shadow roots.
 */
export function hitTest(doc: Document, x: number, y: number, ownHost: Element, pierceShadow: boolean): Element | null {
  let el = doc.elementFromPoint(x, y);
  if (!el || el === ownHost || ownHost.contains(el) || el.closest(`[${OWNED_ATTR}]`)) return null;
  if (pierceShadow) {
    for (let depth = 0; depth < 10 && el.shadowRoot; depth++) {
      const inner: Element | null = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
  }
  if (el === doc.documentElement) return null;
  return el;
}

/** Parent/child navigation that remembers the path taken upward. */
export class SelectionPath {
  private stack: Element[] = [];

  reset(): void {
    this.stack = [];
  }

  parent(current: Element): Element | null {
    const p = current.parentElement ?? ((current.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
    if (!p || p === current.ownerDocument.documentElement) return null;
    this.stack.push(current);
    return p;
  }

  child(current: Element): Element | null {
    const remembered = this.stack.pop();
    if (remembered && current.contains(remembered)) return remembered;
    this.stack = [];
    return current.firstElementChild;
  }
}
