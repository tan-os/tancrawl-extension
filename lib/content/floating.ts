// Floating, draggable panel: the extension's own panel page (sidepanel.html)
// in an iframe over the page. Unlike the browser side panel it does not
// shrink the page's viewport, so full-page clones keep the real width.
// Lives in a closed shadow root on an owned host that captures skip.
import { OWNED_ATTR } from "./dom-capture";

const CSS = `
:host { all: initial; }
.frame { position: fixed; z-index: 2147483647; display: flex; flex-direction: column; min-width: 320px; min-height: 240px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;
  box-shadow: 0 18px 50px rgba(0,0,0,.22), 0 2px 8px rgba(0,0,0,.08); font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.frame.hidden { visibility: hidden; }
.bar { flex: none; display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 6px 0 10px; background: #fafafa;
  border-bottom: 1px solid #f0f0f2; cursor: grab; user-select: none; touch-action: none; color: #374151; }
.bar.dragging { cursor: grabbing; }
.grip { display: grid; grid-template-columns: repeat(3, 3px); gap: 2px; opacity: .5; }
.grip i { width: 3px; height: 3px; border-radius: 50%; background: #6b7280; }
.title { flex: 1; font-weight: 600; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar button { all: unset; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; cursor: pointer; color: #4b5563; }
.bar button:hover { background: #eceef1; }
.bar button:focus-visible { outline: 2px solid #2563eb; }
.bar svg { width: 14px; height: 14px; }
iframe { flex: 1; width: 100%; border: 0; background: #fff; }
.frame.busy iframe { pointer-events: none; }
.resize { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none;
  background: linear-gradient(135deg, transparent 50%, #d1d5db 50%, #d1d5db 60%, transparent 60%, transparent 70%, #d1d5db 70%, #d1d5db 80%, transparent 80%); }
`;

const ICON_MIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const POS_KEY = "ui:floatingRect";

export class FloatingPanel {
  readonly host: HTMLElement;
  private frame: HTMLDivElement;
  private iframe: HTMLIFrameElement;
  private collapsed = false;
  private rect: { left: number; top: number; width: number; height: number };

  constructor(doc: Document, src: string, onClose: () => void) {
    this.host = doc.createElement("wec-floating-root");
    this.host.setAttribute(OWNED_ATTR, "");
    const root = this.host.attachShadow({ mode: "closed" });
    const style = doc.createElement("style");
    style.textContent = CSS;

    const width = Math.min(420, innerWidth - 32);
    const height = Math.min(820, innerHeight - 32);
    this.rect = { left: innerWidth - width - 16, top: 16, width, height };
    // Restore the last position from extension storage (never the page's own storage).
    void chrome.storage.local.get(POS_KEY).then((v) => {
      const saved = v[POS_KEY] as FloatingPanel["rect"] | undefined;
      if (saved && [saved.left, saved.top, saved.width, saved.height].every(Number.isFinite)) {
        this.rect = { ...saved };
        this.apply();
      }
    }, () => {});

    this.frame = doc.createElement("div");
    this.frame.className = "frame";
    this.frame.setAttribute("role", "dialog");
    this.frame.setAttribute("aria-label", "Web Element Capture");

    const bar = doc.createElement("div");
    bar.className = "bar";
    bar.title = "Drag to move";
    const grip = doc.createElement("span");
    grip.className = "grip";
    grip.innerHTML = "<i></i><i></i><i></i><i></i><i></i><i></i>";
    const title = doc.createElement("span");
    title.className = "title";
    title.textContent = "Web Element Capture";
    const min = doc.createElement("button");
    min.innerHTML = ICON_MIN;
    min.title = "Collapse";
    min.setAttribute("aria-label", "Collapse floating panel");
    min.addEventListener("click", () => this.toggleCollapsed());
    const close = doc.createElement("button");
    close.innerHTML = ICON_X;
    close.title = "Close";
    close.setAttribute("aria-label", "Close floating panel");
    close.addEventListener("click", onClose);
    bar.append(grip, title, min, close);

    this.iframe = doc.createElement("iframe");
    this.iframe.src = src;
    this.iframe.title = "Web Element Capture panel";
    this.iframe.allow = "clipboard-write";

    const resize = doc.createElement("div");
    resize.className = "resize";
    resize.title = "Drag to resize";

    this.frame.append(bar, this.iframe, resize);
    root.append(style, this.frame);

    this.dragWith(bar, (dx, dy, start) => {
      this.rect.left = start.left + dx;
      this.rect.top = start.top + dy;
    });
    this.dragWith(resize, (dx, dy, start) => {
      this.rect.width = Math.max(320, start.width + dx);
      this.rect.height = Math.max(240, start.height + dy);
    });
    addEventListener("resize", this.onViewportResize);

    this.apply();
    (doc.documentElement ?? doc.body).appendChild(this.host);
  }

  /** Pointer-driven move/resize; the iframe ignores the pointer meanwhile so drags never stall. */
  private dragWith(handle: HTMLElement, update: (dx: number, dy: number, start: FloatingPanel["rect"]) => void): void {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || (e.target as Element).closest("button")) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const start = { ...this.rect };
      const x0 = e.clientX;
      const y0 = e.clientY;
      this.frame.classList.add("busy");
      handle.classList.add("dragging");
      const move = (ev: PointerEvent) => {
        update(ev.clientX - x0, ev.clientY - y0, start);
        this.apply();
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        this.frame.classList.remove("busy");
        handle.classList.remove("dragging");
        this.save();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  private onViewportResize = (): void => this.apply();

  /** Clamp into the viewport (the title bar always stays reachable) and position. */
  private apply(): void {
    const r = this.rect;
    r.width = Math.min(r.width, Math.max(320, innerWidth - 16));
    r.height = Math.min(r.height, Math.max(240, innerHeight - 16));
    r.left = Math.min(Math.max(8 - r.width + 120, r.left), innerWidth - 120);
    r.top = Math.min(Math.max(0, r.top), innerHeight - 30);
    Object.assign(this.frame.style, {
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: this.collapsed ? "30px" : `${r.height}px`,
      minHeight: this.collapsed ? "30px" : "",
    });
  }

  private save(): void {
    void chrome.storage.local.set({ [POS_KEY]: { ...this.rect } }).catch(() => {});
  }

  private toggleCollapsed(): void {
    this.collapsed = !this.collapsed;
    this.iframe.style.display = this.collapsed ? "none" : "";
    this.apply();
  }

  /** Hide without unloading (element screenshots). */
  setHidden(hidden: boolean): void {
    this.frame.classList.toggle("hidden", hidden);
  }

  destroy(): void {
    removeEventListener("resize", this.onViewportResize);
    this.host.remove();
  }
}
