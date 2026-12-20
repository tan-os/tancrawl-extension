// Extension-owned overlay: everything lives inside one closed shadow root
// attached to a single host element, removed entirely when inspection ends.
import { OWNED_ATTR } from "./dom-capture";
import { boxShorthand, summarizeStyle } from "./style-summary";

const CSS = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.catcher { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; background: transparent; }
.catcher[hidden] { display: none; }
.box { position: fixed; pointer-events: none; box-sizing: border-box; display: none; }
.hover { background: rgba(66, 133, 244, .18); outline: 2px solid #4285f4; }
.selected { background: rgba(255, 112, 67, .12); outline: 2px dashed #ff7043; }
.tip { position: fixed; display: none; width: 280px; border-radius: 10px; background: #fff; color: #111827; border: 1px solid #e5e7eb; box-shadow: 0 8px 28px rgba(0,0,0,.18); overflow: hidden; }
.tip .head { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 8px 10px; border-bottom: 1px solid #f0f0f2; background: #fafafa; }
.tip .name { font: 600 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #7c3aed; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tip .dims { font: 11px ui-monospace, Menlo, monospace; color: #6b7280; white-space: nowrap; }
.tip .rows { display: grid; grid-template-columns: 92px 1fr; gap: 3px 8px; padding: 8px 10px; }
.tip .k { color: #6b7280; }
.tip .v { font: 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: #111827; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 5px; }
.tip .sw { flex: none; width: 11px; height: 11px; border-radius: 3px; border: 1px solid rgba(0,0,0,.15); }
.bar { position: fixed; right: 16px; bottom: 16px; display: flex; gap: 4px; align-items: center; padding: 6px; border-radius: 8px; background: #111827; color: #f9fafb; pointer-events: auto; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
.bar[hidden] { display: none; }
.bar button { all: unset; cursor: pointer; padding: 4px 8px; border-radius: 5px; background: #374151; color: #f9fafb; font: 12px system-ui, sans-serif; }
.bar button:hover { background: #4b5563; }
.bar button:focus-visible { outline: 2px solid #93c5fd; }
.bar button.primary { background: #2563eb; }
.bar .status { max-width: 260px; padding: 0 6px; color: #d1d5db; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

export type ToolbarAction = "pick" | "parent" | "child" | "copy" | "stop";

export class Overlay {
  readonly host: HTMLElement;
  private root: ShadowRoot;
  readonly catcher: HTMLDivElement;
  private hoverBox: HTMLDivElement;
  private selectedBox: HTMLDivElement;
  private tip: HTMLDivElement;
  private bar: HTMLDivElement;
  private status: HTMLSpanElement;
  /** Container inside the shadow root for temporary helper nodes. */
  readonly mount: HTMLDivElement;

  constructor(doc: Document, onAction: (a: ToolbarAction) => void, showToolbar: boolean) {
    this.host = doc.createElement("wec-inspector-root");
    this.host.setAttribute(OWNED_ATTR, "");
    this.root = this.host.attachShadow({ mode: "closed" });
    const style = doc.createElement("style");
    style.textContent = CSS;
    const layer = doc.createElement("div");
    layer.className = "layer";
    this.catcher = doc.createElement("div");
    this.catcher.className = "catcher";
    this.hoverBox = doc.createElement("div");
    this.hoverBox.className = "box hover";
    this.selectedBox = doc.createElement("div");
    this.selectedBox.className = "box selected";
    this.tip = doc.createElement("div");
    this.tip.className = "tip";
    this.bar = doc.createElement("div");
    this.bar.className = "bar";
    this.bar.hidden = !showToolbar;
    this.status = doc.createElement("span");
    this.status.className = "status";
    this.status.textContent = "Click an element to capture it";
    const buttons: [ToolbarAction, string, string][] = [
      ["pick", "Pick", "Pick another element"],
      ["parent", "↑ Parent", "Select parent (Arrow Up)"],
      ["child", "↓ Child", "Select child (Arrow Down)"],
      ["copy", "Copy HTML+CSS", "Copy the selected element and generated CSS"],
      ["stop", "✕", "Stop inspecting (Esc)"],
    ];
    this.bar.append(this.status);
    for (const [action, label, title] of buttons) {
      const b = doc.createElement("button");
      b.textContent = label;
      b.title = title;
      b.setAttribute("aria-label", title);
      if (action === "copy") b.className = "primary";
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onAction(action);
      });
      this.bar.append(b);
    }
    this.mount = doc.createElement("div");
    layer.append(this.catcher, this.selectedBox, this.hoverBox, this.tip, this.bar, this.mount);
    this.root.append(style, layer);
    (doc.documentElement ?? doc.body).appendChild(this.host);
  }

  /** True when an event originated from the extension's own toolbar. */
  isOwnEvent(e: Event): boolean {
    return e.composedPath().includes(this.bar);
  }

  setPicking(picking: boolean): void {
    this.catcher.hidden = !picking;
    if (!picking) this.showHover(null);
  }

  setStatus(text: string): void {
    this.status.textContent = text;
    this.status.title = text;
  }

  showHover(el: Element | null): void {
    this.place(this.hoverBox, el);
    if (!el) {
      this.tip.style.display = "none";
      return;
    }
    this.renderCard(el);
    this.tip.style.display = "block";
    // Position next to the element, kept inside the viewport.
    const r = el.getBoundingClientRect();
    const w = this.tip.offsetWidth || 280;
    const h = this.tip.offsetHeight || 260;
    let top = r.bottom + 8;
    if (top + h > innerHeight - 8) top = r.top - h - 8;
    if (top < 8) top = Math.min(Math.max(8, r.top + 8), innerHeight - h - 8);
    const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
    this.tip.style.top = `${Math.max(8, top)}px`;
    this.tip.style.left = `${left}px`;
  }

  /** Hover card: element, font, weight, size, line height, letter spacing, colors, z-index, spacing. */
  private renderCard(el: Element): void {
    const doc = this.tip.ownerDocument;
    const s = summarizeStyle(el);
    const head = doc.createElement("div");
    head.className = "head";
    const name = doc.createElement("span");
    name.className = "name";
    name.textContent = s.label;
    const dims = doc.createElement("span");
    dims.className = "dims";
    dims.textContent = `${s.width} × ${s.height}`;
    head.append(name, dims);
    const rows = doc.createElement("div");
    rows.className = "rows";
    const row = (k: string, v: string, swatch?: string) => {
      const kk = doc.createElement("span");
      kk.className = "k";
      kk.textContent = k;
      const vv = doc.createElement("span");
      vv.className = "v";
      if (swatch) {
        const sw = doc.createElement("span");
        sw.className = "sw";
        sw.style.background = swatch;
        vv.append(sw);
      }
      vv.append(doc.createTextNode(v));
      vv.title = v;
      rows.append(kk, vv);
    };
    row("Font", s.fontName || s.fontFamily);
    row("Weight", `${s.fontWeight}${s.fontWeightName ? ` ${s.fontWeightName}` : ""}`);
    row("Size", s.fontSize);
    row("Line height", s.lineHeight);
    row("Letter", s.letterSpacing);
    row("Color", s.color, s.color);
    const bgImage = s.backgroundImage !== "none" ? " + image" : "";
    row("Background", `${s.backgroundColor}${bgImage}`, s.backgroundColor);
    row("z-index", s.position === "static" && s.zIndex === "auto" ? "auto" : `${s.zIndex} (${s.position})`);
    row("Margin", boxShorthand(s.margin));
    row("Padding", boxShorthand(s.padding));
    if (s.gap !== "normal") row("Gap", s.gap);
    this.tip.replaceChildren(head, rows);
  }

  /** Hide every overlay element (used while taking element screenshots). */
  setHidden(hidden: boolean): void {
    this.host.style.setProperty("display", hidden ? "none" : "block", "important");
  }

  showSelected(el: Element | null): void {
    this.place(this.selectedBox, el);
  }

  private place(box: HTMLDivElement, el: Element | null): void {
    if (!el || !el.isConnected) {
      box.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, {
      display: "block",
      top: `${r.top}px`,
      left: `${r.left}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
  }

  destroy(): void {
    this.host.remove();
  }
}
