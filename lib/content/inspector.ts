// Inspector controller for the on-demand content script
// (entrypoints/inspector.content.ts). Idempotent: re-injection reuses it.
import { isContentRequest, type ContentEvent, type ContentRequest } from "../shared/messages";
import type { CaptureSettings, ElementCapture } from "../shared/types";
import { DEFAULT_SETTINGS } from "../shared/types";
import { buildClipboardText } from "../shared/export-format";
import { captureElement } from "./capture";
import { CaptureError } from "./dom-capture";
import { fetchAsset } from "./asset-capture";
import { Overlay, type ToolbarAction } from "./overlay";
import { SelectionPath, hitTest } from "./selection";
import { FloatingPanel } from "./floating";
import { collectPageInfo } from "./page-info";
import { auditPage } from "./audit";
import { findElement, highlight } from "./locate";
import { loadRemoteSheets, type RemoteSheets } from "./remote-sheets";
import { MotionCancelled, MotionRecorder, type MotionRecording } from "./motion-record";
import { openStage, sameContent } from "./motion-stage";
import { hasMotion } from "../shared/motion";

declare global {
  interface Window {
    __wecInspector?: Inspector;
  }
}

function send(event: ContentEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    /* service worker may be restarting; state is re-synced on next action */
  });
}

class Inspector {
  private overlay: Overlay | null = null;
  private floating: FloatingPanel | null = null;
  /** Cross-origin stylesheets their servers let us read (CORS), by URL. */
  private remoteSheets: RemoteSheets = new Map();
  /** Viewport width when the panel last popped out of the browser side panel. */
  private poppedOut: { width: number; at: number } | null = null;
  private settings: CaptureSettings = DEFAULT_SETTINGS;
  private picking = false;
  private hovered: Element | null = null;
  private selected: Element | null = null;
  private lastCapture: ElementCapture | null = null;
  private path = new SelectionPath();
  private lastPointer: { x: number; y: number } | null = null;
  private rafPending = false;
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private staleTimer: number | undefined;
  private staleNotified = false;

  get active(): boolean {
    return this.overlay !== null;
  }

  start(settings: CaptureSettings): void {
    this.settings = settings;
    if (!this.overlay) {
      this.overlay = new Overlay(document, (a) => this.onToolbar(a), settings.showFloatingToolbar);
      // Keep the floating panel above the click catcher (equal z-index: later in DOM wins).
      this.floating?.host.before(this.overlay.host);
      this.overlay.catcher.addEventListener("pointermove", this.onPointerMove, true);
      this.overlay.catcher.addEventListener("click", this.onClick, true);
      for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "contextmenu", "auxclick"])
        this.overlay.catcher.addEventListener(t, this.swallow, true);
      window.addEventListener("keydown", this.onKeyDown, true);
      window.addEventListener("scroll", this.schedule, true);
      window.addEventListener("resize", this.schedule, true);
      window.addEventListener("pagehide", this.onPageHide, true);
      // Ready by the time an element is picked; page clones wait for it.
      void loadRemoteSheets(document, this.remoteSheets);
    }
    this.setPicking(true);
    this.emitState();
  }

  stop(): void {
    if (!this.overlay) return;
    window.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("scroll", this.schedule, true);
    window.removeEventListener("resize", this.schedule, true);
    window.removeEventListener("pagehide", this.onPageHide, true);
    this.disconnectObservers();
    this.overlay.destroy();
    this.overlay = null;
    this.picking = false;
    this.hovered = null;
    this.selected = null;
    this.path.reset();
    this.emitState();
  }

  private emitState(): void {
    send({ type: "wec/event/state", active: this.active, hasSelection: !!this.selected });
  }

  private setPicking(on: boolean): void {
    this.picking = on;
    this.overlay?.setPicking(on);
    if (on) this.overlay?.setStatus("Click an element to capture it (Esc to stop)");
  }

  private swallow = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  private onPointerMove = (e: PointerEvent): void => {
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.schedule();
  };

  private hitAtPointer(): Element | null {
    if (!this.overlay || !this.lastPointer) return null;
    const catcher = this.overlay.catcher;
    const prev = catcher.style.pointerEvents;
    catcher.style.pointerEvents = "none";
    try {
      return hitTest(document, this.lastPointer.x, this.lastPointer.y, this.overlay.host, this.settings.captureShadowDom);
    } finally {
      catcher.style.pointerEvents = prev;
    }
  }

  private schedule = (): void => {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      if (!this.overlay) return;
      if (this.picking) {
        this.hovered = this.hitAtPointer();
        this.overlay.showHover(this.hovered);
      }
      this.overlay.showSelected(this.selected);
    });
  };

  private onClick = (e: MouseEvent): void => {
    this.swallow(e);
    this.lastPointer = { x: e.clientX, y: e.clientY };
    const target = this.hitAtPointer();
    if (target) {
      this.path.reset();
      this.select(target);
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.overlay) return;
    if (e.key === "Escape") {
      this.swallow(e);
      this.stop();
    } else if (e.key === "ArrowUp" && (this.selected || this.hovered)) {
      this.swallow(e);
      this.parent();
    } else if (e.key === "ArrowDown" && this.selected) {
      this.swallow(e);
      this.child();
    } else if (e.key === "Enter" && this.picking && this.hovered) {
      this.swallow(e);
      this.select(this.hovered);
    }
  };

  private onPageHide = (): void => this.stop();

  private onToolbar(action: ToolbarAction): void {
    switch (action) {
      case "pick":
        this.setPicking(true);
        break;
      case "parent":
        this.parent();
        break;
      case "child":
        this.child();
        break;
      case "copy":
        void this.copy();
        break;
      case "stop":
        this.stop();
        break;
    }
  }

  parent(): void {
    const from = this.selected ?? this.hovered;
    if (!from) return;
    const p = this.path.parent(from);
    if (p) this.select(p);
    else this.overlay?.setStatus("Already at the top-level element (<body>)");
  }

  child(): void {
    if (!this.selected) return;
    const c = this.path.child(this.selected);
    if (c) this.select(c);
    else this.overlay?.setStatus("Selected element has no child elements");
  }

  /** Select the ancestor `levels` steps above the current selection (breadcrumb). */
  ancestor(levels: number): void {
    if (!this.selected) return;
    let el: Element | null = this.selected;
    for (let i = 0; i < levels && el; i++) {
      const p: Element | null = this.path.parent(el);
      if (!p) break;
      el = p;
    }
    if (el && el !== this.selected) this.select(el);
  }

  /** Scroll the selection into view, hide overlays and report its viewport rect. */
  async prepareShot(): Promise<{ x: number; y: number; width: number; height: number; dpr: number } | null> {
    if (!this.selected?.isConnected || !this.overlay) return null;
    const r0 = this.selected.getBoundingClientRect();
    this.selected.scrollIntoView({ block: r0.height < innerHeight ? "center" : "start", inline: "nearest" });
    this.overlay.setHidden(true);
    this.floating?.setHidden(true);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const r = this.selected.getBoundingClientRect();
    const x = Math.max(0, r.left);
    const y = Math.max(0, r.top);
    return {
      x,
      y,
      width: Math.min(r.right, innerWidth) - x,
      height: Math.min(r.bottom, innerHeight) - y,
      dpr: devicePixelRatio,
    };
  }

  endShot(): void {
    this.overlay?.setHidden(false);
    this.floating?.setHidden(false);
    this.schedule();
  }

  clear(): void {
    this.selected = null;
    this.lastCapture = null;
    this.disconnectObservers();
    this.overlay?.showSelected(null);
    this.setPicking(true);
    this.emitState();
  }

  select(el: Element): void {
    if (!this.overlay) return;
    this.selected = el;
    this.setPicking(false);
    this.overlay.showSelected(el);
    this.observe(el);
    this.capture();
  }

  capture(): ElementCapture | string {
    if (!this.selected || !this.overlay) return "Nothing is selected.";
    let result: ElementCapture | string;
    this.overlay.setStatus("Capturing…");
    try {
      const started = performance.now();
      const capture = captureElement(this.selected, this.settings, this.overlay.mount, this.remoteSheets);
      this.lastCapture = capture;
      this.staleNotified = false;
      const ms = Math.round(performance.now() - started);
      this.overlay.setStatus(`Captured <${capture.element.tagName}> · ${capture.element.nodeCount} nodes · ${ms} ms`);
      send({ type: "wec/event/capture", capture });
      result = capture;
    } catch (e) {
      const message = e instanceof CaptureError ? e.message : `Capture failed: ${e instanceof Error ? e.message : String(e)}`;
      this.overlay.setStatus(message);
      send({ type: "wec/event/error", message });
      result = message;
    }
    this.emitState();
    return result;
  }

  /**
   * Clone the whole page: optionally scroll through it first so lazy-loaded
   * images/sections resolve, then capture <body>.
   */
  async capturePage(settings: CaptureSettings, warm: boolean): Promise<ElementCapture | string> {
    // The side panel may have just closed (clone pops out to the floating
    // panel): wait until the viewport width stops changing so the page is
    // laid out at its full width before anything is measured.
    await this.settleViewport();
    this.start(settings);
    this.setPicking(false);
    if (warm) {
      try {
        const recorded = await this.captureRecorded(settings);
        if (recorded) return recorded;
      } catch (e) {
        if (e instanceof MotionCancelled) return "Export cancelled.";
        // The page is still cloned, without its script-driven animation.
        console.warn("[Web Element Capture] animation recording failed:", e);
      }
      this.overlay?.setStatus("Loading lazy content…");
      const startY = scrollY;
      const height = Math.min(document.documentElement.scrollHeight, 60_000);
      for (let y = 0; y < height; y += Math.round(innerHeight * 0.8)) {
        scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      scrollTo(0, startY);
      // Let scroll-triggered reveals and fades finish before measuring.
      await new Promise((r) => setTimeout(r, 2000));
    }
    await loadRemoteSheets(document, this.remoteSheets);
    this.path.reset();
    this.selected = document.body;
    this.overlay?.showSelected(document.body);
    this.observe(document.body);
    return this.capture();
  }

  /**
   * Record the page's script-driven animation in a fresh copy of the page and
   * capture that copy. Null when it has none, or cannot be framed.
   */
  private async captureRecorded(settings: CaptureSettings): Promise<ElementCapture | null> {
    const overlay = this.overlay;
    if (!overlay) return null;
    const live = document;
    const stage = await openStage(overlay.mount);
    if (!stage) return null;
    let recorder: MotionRecorder | null = null;
    try {
      recorder = new MotionRecorder(stage.doc, {
        cancelled: () => this.overlay !== overlay,
        mount: overlay.mount,
        progress: (text) => overlay.setStatus(text),
      });
      await recorder.recordIntro();
      if (!stage.doc.body || !sameContent(stage.doc, live)) return null;
      await recorder.recordScroll();
      const recording: MotionRecording = recorder.finish();
      if (!hasMotion(recording.motion)) return null;
      overlay.setStatus("Capturing…");
      await loadRemoteSheets(stage.doc, this.remoteSheets);
      const capture = captureElement(stage.doc.body, settings, overlay.mount, this.remoteSheets, recording);
      this.path.reset();
      this.selected = live.body;
      this.lastCapture = capture;
      overlay.setStatus(`Captured <body> · ${capture.element.nodeCount} nodes · ${recording.motion.scroll.length + recording.motion.intro.length} animation tracks`);
      this.emitState();
      return capture;
    } finally {
      recorder?.stop();
      stage.close();
    }
  }

  private async settleViewport(): Promise<void> {
    // Right after popping out, the browser side panel is still closing: give
    // the page a moment to widen so the clone is laid out at the full window
    // width instead of the width left over next to the side panel.
    const pop = this.poppedOut;
    this.poppedOut = null;
    if (pop && Date.now() - pop.at < 5000 && innerWidth <= pop.width) {
      await new Promise<void>((resolve) => {
        const done = () => {
          removeEventListener("resize", onResize);
          clearTimeout(timer);
          resolve();
        };
        const onResize = () => {
          if (innerWidth > pop.width) done();
        };
        const timer = setTimeout(done, 2500);
        addEventListener("resize", onResize);
      });
    }
    let width = innerWidth;
    let stable = 0;
    for (let i = 0; i < 30 && stable < 3; i++) {
      await new Promise((r) => setTimeout(r, 100));
      stable = innerWidth === width ? stable + 1 : 0;
      width = innerWidth;
    }
  }

  float(src: string): void {
    if (this.floating) return;
    this.poppedOut = { width: innerWidth, at: Date.now() };
    this.floating = new FloatingPanel(document, src, () => this.unfloat());
  }

  unfloat(): void {
    this.floating?.destroy();
    this.floating = null;
  }

  private async copy(): Promise<void> {
    if (!this.lastCapture) {
      this.overlay?.setStatus("Select an element first");
      return;
    }
    try {
      await navigator.clipboard.writeText(buildClipboardText(this.lastCapture, "html-css"));
      this.overlay?.setStatus("Copied HTML + CSS to the clipboard");
    } catch {
      this.overlay?.setStatus("Clipboard unavailable here — use Copy in the side panel");
    }
  }

  private observe(el: Element): void {
    this.disconnectObservers();
    this.resizeObserver = new ResizeObserver(this.schedule);
    this.resizeObserver.observe(el);
    // Mutations only mark the capture stale (debounced); we never auto-recapture.
    this.mutationObserver = new MutationObserver(() => {
      if (this.staleNotified) return;
      clearTimeout(this.staleTimer);
      this.staleTimer = window.setTimeout(() => {
        this.staleNotified = true;
        send({ type: "wec/event/stale" });
      }, 1000);
      this.schedule();
    });
    this.mutationObserver.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  }

  private disconnectObservers(): void {
    this.resizeObserver?.disconnect();
    this.mutationObserver?.disconnect();
    this.resizeObserver = null;
    this.mutationObserver = null;
    clearTimeout(this.staleTimer);
  }

  handle(msg: ContentRequest, reply: (r: unknown) => void): boolean {
    switch (msg.type) {
      case "wec/content/ping":
        reply({ ok: true, data: { active: this.active, hasSelection: !!this.selected, floating: !!this.floating } });
        return false;
      case "wec/content/start":
        this.start(msg.settings);
        break;
      case "wec/content/stop":
        this.stop();
        break;
      case "wec/content/pick":
        if (!this.active) this.start(this.settings);
        else this.setPicking(true);
        break;
      case "wec/content/parent":
        this.parent();
        break;
      case "wec/content/child":
        this.child();
        break;
      case "wec/content/refresh":
        this.settings = msg.settings;
        if (!this.selected) {
          reply({ ok: false, error: "No element is selected on the page (it may have been removed or the page reloaded)." });
          return false;
        }
        if (!this.selected.isConnected) {
          reply({ ok: false, error: "The selected element is no longer in the page. Pick it again." });
          return false;
        }
        this.capture();
        break;
      case "wec/content/clear":
        this.clear();
        break;
      case "wec/content/ancestor":
        this.ancestor(msg.levels);
        break;
      case "wec/content/prepare-shot":
        this.prepareShot().then((rect) =>
          reply(rect ? { ok: true, data: rect } : { ok: false, error: "Select an element first (it may have been removed)." }),
        );
        return true;
      case "wec/content/capture-page":
        this.capturePage(msg.settings, msg.warm).then((r) =>
          reply(typeof r === "string" ? { ok: false, error: r } : { ok: true, data: r }),
        );
        return true;
      case "wec/content/end-shot":
        this.endShot();
        break;
      case "wec/content/page-info":
        try {
          reply({ ok: true, data: collectPageInfo(document) });
        } catch (e) {
          reply({ ok: false, error: `Could not read the page: ${e instanceof Error ? e.message : String(e)}` });
        }
        return false;
      case "wec/content/audit":
        auditPage(document, window).then(
          (data) => reply({ ok: true, data }),
          (e: unknown) => reply({ ok: false, error: `Could not audit the page: ${e instanceof Error ? e.message : String(e)}` }),
        );
        return true;
      case "wec/content/locate": {
        const el = findElement(document, msg.selector);
        if (!el) {
          reply({ ok: false, error: "This element isn't on the page right now. It may have changed since the report." });
          return false;
        }
        if (msg.inspect) {
          el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          this.start(msg.settings);
          this.path.reset();
          this.select(el);
        } else highlight(el);
        break;
      }
      case "wec/content/float":
        this.float(msg.src);
        break;
      case "wec/content/unfloat":
        this.unfloat();
        break;
      case "wec/content/fetch-asset":
        fetchAsset(msg.url, msg.maxBytes).then(reply);
        return true; // async reply
    }
    reply({ ok: true });
    return false;
  }
}

/** Install the inspector once per page (re-injection reuses the instance). */
export function installInspector(): void {
  if (window.__wecInspector) return;
  const inspector = new Inspector();
  window.__wecInspector = inspector;
  chrome.runtime.onMessage.addListener((msg: unknown, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (!isContentRequest(msg)) return false;
    return inspector.handle(msg, reply);
  });
}
