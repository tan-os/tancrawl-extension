// Records what a page's own scripts do to the DOM: over time while it loads,
// and at every scroll position. Observes only (MutationObserver and scrolling);
// no page code is read, copied or called.
import type { MotionCapture, MotionLoop, MotionTrack } from "../shared/motion";
import { bends, introKeys, isSetupOnly, parseStyle, scrollKeys, type ScrollSample } from "../shared/motion";

const TRACKED = /^(style|class|hidden|open|aria-[\w-]+|data-(?!wec-)[\w-]+)$/;
const TRACKED_SVG = /^(transform|d|points|cx|cy|r|rx|ry|x|y|x1|x2|y1|y2|width|height|opacity|offset|viewBox|stroke-dash(array|offset))$/;
const TEXT = "#text";
const MAX_FRAME_BYTES = 36_000_000;
const QUIET_MS = 90;
const STEP_CAP_MS = 2500;
const LOOP_CAP_MS = 40_000;

type LoopEvents = Map<Watched, Map<string, [number, string | null][]>>;

export class MotionCancelled extends Error {}

interface Watched {
  el: Element;
  /** Value of each tracked attribute before its first change. */
  base: Map<string, string | null>;
  /** Changing with nothing scrolling: a clock, a timer, a carousel. */
  live: Set<string>;
}

interface Sample {
  y: number;
  values: Map<Watched, Map<string, string | null>>;
  timing: Map<Watched, { start: number; end: number }>;
  began: number;
  pinned: Set<Watched>;
}

export interface MotionRecording {
  motion: MotionCapture;
  /** Marker (data-wec-m) for each element that has a track. */
  markers: Map<Element, string>;
  /** Attribute values of each element at the top of the page. */
  initial: Map<Element, Map<string, string | null>>;
  canvases: Set<Element>;
}

/** Position on screen changes that count as movement (ignores the tail of easing curves). */
function moved(a: string | null, b: string | null): boolean {
  if (a === b) return false;
  if (a === null || b === null) return true;
  const re = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
  const na = a.match(re) ?? [];
  const nb = b.match(re) ?? [];
  if (na.length !== nb.length || a.replace(re, "") !== b.replace(re, "")) return true;
  return na.some((n, i) => Math.abs(Number(n) - Number(nb[i])) > (Math.abs(Number(n)) > 5 ? 0.25 : 0.002));
}

/** Same state, allowing for one frame of progress. */
function near(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const re = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
  const na = a.match(re) ?? [];
  const nb = b.match(re) ?? [];
  if (na.length !== nb.length || a.replace(re, "") !== b.replace(re, "")) return false;
  return na.every((n, i) => Math.abs(Number(n) - Number(nb[i])) < 0.01);
}

export class MotionRecorder {
  private readonly win: Window;
  private readonly watched = new Map<Element, Watched>();
  private readonly observer: MutationObserver;
  private lastMove = 0;
  private stepStart = 0;
  private timing = new Map<Watched, { start: number; end: number }>();
  private introEvents = new Map<Watched, Map<string, [number, string | null][]>>();
  private dirty = new Map<Watched, Set<string>>();
  /** Scroll positions where an element would not come to rest. */
  private busySteps = new Map<Watched, number[]>();
  private readonly loops: { ms: number; events: LoopEvents }[] = [];
  private readonly samples: Sample[] = [];
  private readonly playing = new Set<Element>();
  private readonly canvasFrames = new Map<Element, { y: number; hash: string; url: string }[]>();
  private frameBytes = 0;

  constructor(
    private readonly doc: Document,
    private readonly options: { cancelled: () => boolean; progress: (text: string) => void; mount: Node & ParentNode },
  ) {
    this.win = doc.defaultView!;
    this.observer = new MutationObserver((list) => this.onMutations(list));
    this.observer.observe(doc, { subtree: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true, childList: true });
  }

  stop(): void {
    this.observer.disconnect();
  }

  private read(el: Element, attr: string): string | null {
    return attr === TEXT ? el.textContent : el.getAttribute(attr);
  }

  private onMutations(list: MutationRecord[]): void {
    const now = performance.now();
    for (const r of list) {
      let el: Element | null;
      let attr: string;
      let old: string | null;
      if (r.type === "attributes") {
        el = r.target as Element;
        attr = r.attributeName!;
        if (!TRACKED.test(attr) && !(el.namespaceURI === "http://www.w3.org/2000/svg" && TRACKED_SVG.test(attr))) continue;
        old = r.oldValue;
      } else if (r.type === "characterData") {
        el = r.target.parentElement;
        if (!el || el.childNodes.length !== 1) continue;
        attr = TEXT;
        old = r.oldValue;
      } else {
        // Text swapped by replacing its only text node.
        el = r.target as Element;
        const nodes = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
        if (el.nodeType !== 1 || !r.removedNodes.length || !r.addedNodes.length || nodes.some((n) => n.nodeType !== 3)) continue;
        attr = TEXT;
        old = Array.from(r.removedNodes, (n) => n.textContent).join("");
      }
      if (!el || /^(head|script|style|title|meta|link|noscript)$/.test(el.localName) || el.closest("head")) continue;
      // Text in a form field is form data, which is not exported.
      if (attr === TEXT && el.localName === "textarea") continue;
      let w = this.watched.get(el);
      if (!w) this.watched.set(el, (w = { el, base: new Map(), live: new Set() }));
      if (!w.base.has(attr)) w.base.set(attr, old);
      let attrs = this.dirty.get(w);
      if (!attrs) this.dirty.set(w, (attrs = new Set()));
      attrs.add(attr);
      if (w.live.has(attr) || !moved(old, this.read(el, attr))) continue;
      this.lastMove = now;
      const t = this.timing.get(w);
      if (t) t.end = now;
      else this.timing.set(w, { start: now, end: now });
    }
  }

  /** Wait for the page's next frame (or a short while, if it is not rendering). */
  private frame(): Promise<void> {
    if (this.options.cancelled()) return Promise.reject(new MotionCancelled());
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 200);
      this.win.requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /**
   * Resolves after the page has drawn its frame but before it is shown: the
   * only moment a WebGL canvas can be read. ResizeObserver callbacks run then.
   */
  private async drawnFrame(): Promise<void> {
    await this.frame();
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;width:1px;height:1px;visibility:hidden;";
    this.options.mount.appendChild(probe);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 200);
      new ResizeObserver((_e, observer) => {
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      }).observe(probe);
    });
    probe.remove();
  }

  /** Follow the page from load until its opening animation comes to rest. */
  async recordIntro(maxMs = 20_000): Promise<void> {
    const start = performance.now();
    this.lastMove = start;
    this.options.progress("Recording the opening animation…");
    for (;;) {
      await this.frame();
      const now = performance.now();
      this.flushIntro(now);
      const loaded = this.doc.readyState === "complete";
      const still = now - this.lastMove;
      // Scripts hide what they are about to reveal, and on a busy machine may
      // take seconds to start: wait longer while something is still held back.
      if (now - start > maxMs || (loaded && now - start > 2500 && still > 1500 && (still > 6000 || !this.holdsBack()))) break;
    }
  }

  /** Is content on screen kept hidden by a style the page's scripts set? */
  private holdsBack(): boolean {
    for (const w of this.watched.values()) {
      const style = parseStyle(w.el.getAttribute("style"));
      if (!(Number(style.get("opacity") ?? 1) < 0.05 || style.get("visibility") === "hidden")) continue;
      const r = w.el.getBoundingClientRect();
      if (r.width * r.height > 0 && r.bottom > 0 && r.top < this.win.innerHeight && r.right > 0 && r.left < this.win.innerWidth) return true;
    }
    return false;
  }

  private flushIntro(now: number): void {
    for (const [w, attrs] of this.dirty) {
      let byAttr = this.introEvents.get(w);
      if (!byAttr) this.introEvents.set(w, (byAttr = new Map()));
      for (const attr of attrs) {
        let events = byAttr.get(attr);
        if (!events) byAttr.set(attr, (events = [[-1, w.base.get(attr) ?? null]]));
        events.push([now, this.read(w.el, attr)]);
      }
    }
    this.dirty.clear();
  }

  private scrollMax(): number {
    return Math.max(0, this.doc.documentElement.scrollHeight - this.win.innerHeight);
  }

  /** Scroll to y and wait until the page has finished reacting. */
  private async visit(y: number): Promise<void> {
    this.timing = new Map();
    this.stepStart = performance.now();
    this.lastMove = this.stepStart;
    this.win.scrollTo({ top: y, behavior: "instant" });
    await this.frame();
    await this.frame();
    for (;;) {
      await this.frame();
      const now = performance.now();
      if (now - this.lastMove > QUIET_MS) return;
      if (now - this.stepStart > STEP_CAP_MS) break;
    }
    // Still moving: after a few such stops it is running on its own clock.
    const now = performance.now();
    for (const [w, t] of this.timing)
      if (now - t.end < 100 && t.end - t.start > 1500) {
        const at = [...(this.busySteps.get(w) ?? []), y];
        this.busySteps.set(w, at);
        if (at.length >= 2) for (const a of w.base.keys()) w.live.add(a);
      }
  }

  private readAll(y: number): Sample {
    const values: Sample["values"] = new Map();
    for (const w of this.watched.values()) values.set(w, new Map([...w.base.keys()].map((a) => [a, this.read(w.el, a)])));
    for (const v of Array.from(this.doc.querySelectorAll("video"))) if (!v.paused && !v.autoplay) this.playing.add(v);
    return { y, values, timing: this.timing, began: this.stepStart, pinned: new Set() };
  }

  private valueIn(s: Sample, w: Watched, attr: string): string | null {
    const own = s.values.get(w);
    return own?.has(attr) ? own.get(attr)! : (w.base.get(attr) ?? null);
  }

  /** Elements pinned to or released from the screen between two samples. */
  private pinChanges(a: Sample, b: Sample): Watched[] {
    const position = (s: Sample, w: Watched) => parseStyle(this.valueIn(s, w, "style")).get("position") ?? "";
    return [...this.watched.values()].filter((w) => w.base.has("style") && position(a, w) !== position(b, w));
  }

  /** Store a frame of each large canvas on screen. Returns true if one changed. */
  private async grabCanvases(y: number): Promise<boolean> {
    let changed = false;
    for (const canvas of Array.from(this.doc.querySelectorAll("canvas"))) {
      const r = canvas.getBoundingClientRect();
      const visible = r.bottom > 0 && r.top < this.win.innerHeight && r.width * r.height > 20_000;
      if (!visible || !canvas.width || !canvas.height) continue;
      await this.drawnFrame();
      try {
        const small = document.createElement("canvas");
        small.width = small.height = 48;
        const sg = small.getContext("2d", { willReadFrequently: true })!;
        const look = () => {
          sg.clearRect(0, 0, 48, 48);
          sg.drawImage(canvas, 0, 0, 48, 48);
          return sg.getImageData(0, 0, 48, 48).data;
        };
        let data = look();
        // Caught between being cleared and redrawn, or before a video frame arrived.
        const drawn = (this.canvasFrames.get(canvas)?.length ?? 0) > 1;
        const blank = () => data.every((v, i) => (i % 4 === 3 ? v === data[3] : v < 3));
        for (let tries = 0; drawn && blank() && tries < 12; tries++) {
          await this.drawnFrame();
          data = look();
        }
        if (drawn && blank()) continue;
        let hash = "";
        for (let i = 0; i < data.length; i += 16) hash += String.fromCharCode(33 + (((data[i]! + data[i + 1]! + data[i + 2]!) / 3 + data[i + 3]!) >> 3));
        const frames = this.canvasFrames.get(canvas) ?? [];
        this.canvasFrames.set(canvas, frames);
        if (frames.at(-1)?.hash === hash) continue;
        if (frames.length) changed = true;
        if (this.frameBytes > MAX_FRAME_BYTES) continue;
        const full = document.createElement("canvas");
        const scale = Math.min(1, 1600 / canvas.width);
        full.width = Math.round(canvas.width * scale);
        full.height = Math.round(canvas.height * scale);
        full.getContext("2d")!.drawImage(canvas, 0, 0, full.width, full.height);
        const url = full.toDataURL("image/webp", 0.72);
        this.frameBytes += url.length;
        frames.push({ y, hash, url });
      } catch {
        // Cross-origin content makes a canvas unreadable; it stays a still image.
      }
    }
    return changed;
  }

  /** Visit the whole scroll range, top to bottom. */
  async recordScroll(): Promise<void> {
    const vh = this.win.innerHeight;
    await this.visit(0);
    this.samples.push(this.readAll(0));
    await this.grabCanvases(0);
    let y = 0;
    let fine = false;
    while (y < this.scrollMax()) {
      const max = this.scrollMax();
      const step = Math.max(Math.round(vh / 7), Math.ceil(max / 260));
      y = Math.min(max, y + (fine ? Math.round(step / 2) : step));
      this.options.progress(`Recording scroll animations… ${Math.round((y / max) * 100)}%`);
      await this.visit(y);
      const prev = this.samples.at(-1)!;
      const sample = this.readAll(y);
      fine = await this.grabCanvases(y);
      const older = this.samples.at(-2);
      fine ||= !!older && this.curves(older, prev, sample);
      if (this.pinChanges(prev, sample).length) await this.refinePin(prev, sample);
      this.samples.push(sample);
    }
    await this.watchIdle();
    await this.recordLoops();
    // Back to the top: what does not return played once.
    await this.visit(0);
    await this.watchIdle();
    this.final = this.readAll(0);
  }

  private final: Sample | null = null;

  /** Is anything following an eased curve that this sampling is too coarse for? */
  private curves(a: Sample, mid: Sample, b: Sample): boolean {
    const at = (s: Sample, v: string | null): ScrollSample => ({ y: s.y, v, delay: 0, duration: 0 });
    for (const w of b.timing.keys()) {
      if (!w.base.has("style") || w.live.has("style")) continue;
      const [x, y, z] = [a, mid, b].map((s) => parseStyle(this.valueIn(s, w, "style")));
      for (const [p, v] of z!) if (bends(`s:${p}`, at(a, x!.get(p) ?? null), at(mid, y!.get(p) ?? null), at(b, v))) return true;
    }
    return false;
  }

  /**
   * Stay where something runs on its own clock and record everything that
   * moves with it, until it is back where it started (one full cycle).
   */
  private async recordLoops(): Promise<void> {
    const pending = [...this.busySteps].filter(([w, at]) => at.length >= 2 && w.el.isConnected);
    const done = new Set<Watched>();
    for (const [w, at] of pending) {
      if (done.has(w)) continue;
      this.options.progress("Recording a repeating animation…");
      await this.visit(at[at.length >> 1]!);
      this.dirty.clear();
      const before = this.readAll(0);
      const events: LoopEvents = new Map();
      // States to come back to; a few, as the first may be a one-off (e.g. text being split).
      const marks: { ms: number; state: Sample }[] = [];
      const start = performance.now();
      let from = 0;
      let ms = 0;
      while (ms < LOOP_CAP_MS) {
        await this.frame();
        ms = performance.now() - start;
        for (const [d, attrs] of this.dirty)
          for (const a of attrs) {
            const now = this.read(d.el, a);
            // A clock would show the time of the recording.
            if (a === TEXT && /\d:\d\d/.test(now ?? "")) continue;
            const mine = events.get(d) ?? new Map<string, [number, string | null][]>();
            events.set(d, mine);
            if (!mine.has(a)) mine.set(a, [[0, this.valueIn(before, d, a)]]);
            mine.get(a)!.push([ms, now]);
          }
        this.dirty.clear();
        const home = marks.find(
          (m) => ms - m.ms > 2000 && [...events].every(([d, own]) => [...own.keys()].every((a) => near(this.valueIn(m.state, d, a), this.read(d.el, a)))),
        );
        if (home) {
          from = home.ms;
          break;
        }
        if (marks.length < 5 && ms > 500 + marks.length * 2300) marks.push({ ms, state: this.readAll(0) });
      }
      // Keep one cycle, starting from the value each element had then.
      for (const own of events.values())
        for (const [a, list] of own) {
          const first = list.filter((e) => e[0] <= from).at(-1)!;
          own.set(a, [[0, first[1]], ...list.filter((e) => e[0] > from).map(([t, v]): [number, string | null] => [t - from, v])]);
        }
      ms -= from;
      for (const [d, m] of events) {
        done.add(d);
        for (const a of m.keys()) d.live.add(a);
      }
      this.loops.push({ ms: Math.round(ms), events });
    }
  }

  /** Locate the scroll position where an element is pinned or released, to about 2px. */
  private async refinePin(before: Sample, after: Sample): Promise<void> {
    let lo = before;
    let hi = after;
    const between: Sample[] = [];
    while (hi.y - lo.y > 2 && between.length < 8) {
      const y = Math.round((lo.y + hi.y) / 2);
      await this.visit(lo.y); // approach downwards, as a reader would
      await this.visit(y);
      const mid = this.readAll(y);
      between.push(mid);
      if (this.pinChanges(lo, mid).length) hi = mid;
      else lo = mid;
    }
    for (const w of this.pinChanges(lo, hi)) hi.pinned.add(w);
    this.samples.push(...between);
    await this.visit(after.y);
  }

  /** Anything that changes while nothing scrolls runs on a timer, not on scroll. */
  private async watchIdle(): Promise<void> {
    this.dirty.clear();
    const until = performance.now() + 1300;
    while (performance.now() < until) await this.frame();
    for (const [w, attrs] of this.dirty) for (const a of attrs) w.live.add(a);
  }

  finish(): MotionRecording {
    this.stop();
    const samples = [...this.samples].sort((a, b) => a.y - b.y);
    const top = samples[0]!;
    const root = this.doc.documentElement;
    const markers = new Map<Element, string>();
    const initial: MotionRecording["initial"] = new Map();
    const mark = (el: Element) => {
      if (el === root) return "html";
      let m = markers.get(el);
      if (!m) markers.set(el, (m = String(markers.size + 1)));
      return m;
    };
    // <html> and <body> layout is the export's own business (it keeps the page scrollable).
    const allowed = (el: Element, p: string) =>
      !((el === root || el === this.doc.body) && p.startsWith("s:") && !/^s:(--|color|background)/.test(p));
    /** One value list per CSS property for style, one per attribute otherwise. */
    const split = (attr: string, values: (string | null)[]): [string, (string | null)[]][] => {
      if (attr === TEXT) return [["t", values]];
      if (attr !== "style") return [[`a:${attr}`, values]];
      const maps = values.map(parseStyle);
      return [...new Set(maps.flatMap((m) => [...m.keys()]))].map((p) => [`s:${p}`, maps.map((m) => m.get(p) ?? null)]);
    };

    const scroll: MotionTrack[] = [];
    const intro: MotionTrack[] = [];
    for (const w of this.watched.values()) {
      if (!w.el.isConnected) continue;
      const attrs = [...w.base.keys()];
      initial.set(w.el, new Map(attrs.map((a) => [a, this.valueIn(top, w, a)])));
      for (const attr of attrs) {
        if (w.live.has(attr)) continue;
        const values = split(attr, samples.map((s) => this.valueIn(s, w, attr)));
        const finals = new Map(split(attr, [this.final ? this.valueIn(this.final, w, attr) : null]));
        for (const [p, list] of values) {
          if (!allowed(w.el, p)) continue;
          const k = scrollKeys(
            p,
            list.map((v, i): ScrollSample => {
              const s = samples[i]!;
              const t = s.timing.get(w);
              return { y: s.y, v, delay: t ? t.start - s.began : 0, duration: t ? t.end - t.start : 0, hard: s.pinned.has(w) };
            }),
          );
          if (!k.length) continue;
          const last = finals.get(p)?.[0] ?? null;
          scroll.push({ m: mark(w.el), p, k, ...(this.final && last !== list[0] && last === list.at(-1) ? { once: 1 as const } : {}) });
        }
      }
    }

    let first = Infinity;
    for (const byAttr of this.introEvents.values()) for (const e of byAttr.values()) if (e[1]) first = Math.min(first, e[1][0]);
    for (const [w, byAttr] of this.introEvents) {
      if (!w.el.isConnected) continue;
      for (const [attr, events] of byAttr) {
        if (w.live.has(attr)) continue;
        for (const [p, list] of split(attr, events.map((e) => e[1]))) {
          if (!allowed(w.el, p) || list.every((v) => v === list[0])) continue;
          // Bookkeeping by scripts (null -> same look) is dropped with the initial state.
          const k = introKeys(p, list.map((v, i): [number, string | null] => [i ? events[i]![0] - first : 0, v]));
          if (k.length > 1) intro.push({ m: mark(w.el), p, k });
        }
      }
    }

    const loops: MotionLoop[] = [];
    for (const { ms, events } of this.loops) {
      const tracks: MotionTrack[] = [];
      for (const [w, byAttr] of events) {
        if (!w.el.isConnected) continue;
        for (const [attr, list] of byAttr)
          for (const [p, values] of split(attr, list.map((e) => e[1]))) {
            if (!allowed(w.el, p) || values.every((v) => v === values[0])) continue;
            const k = introKeys(p, values.map((v, i): [number, string | null] => [list[i]![0], v]));
            if (k.length > 1) tracks.push({ m: mark(w.el), p, k });
          }
      }
      if (tracks.length) loops.push({ ms, tracks });
    }

    const canvases: MotionCapture["canvases"] = [];
    const frames: Record<string, string> = {};
    for (const [el, list] of this.canvasFrames) {
      if (list.length < 3 || !el.isConnected) continue;
      const n = canvases.length + 1;
      canvases.push({
        m: mark(el),
        frames: list.map((f, i): [number, string] => {
          const name = `canvas-${n}-${String(i + 1).padStart(3, "0")}.webp`;
          frames[name] = f.url;
          return [f.y, name];
        }),
      });
    }

    const videos = [...this.playing].filter((v) => v.isConnected).map(mark);
    if (isSetupOnly({ intro, scroll, loops, canvases, videos })) intro.length = 0;

    return {
      motion: {
        viewport: { width: this.win.innerWidth, height: this.win.innerHeight },
        scrollMax: samples.at(-1)!.y,
        intro,
        scroll,
        loops,
        canvases,
        videos,
        frames,
      },
      markers,
      initial,
      canvases: new Set([...this.canvasFrames].filter(([el, l]) => l.length >= 3 && el.isConnected).map(([el]) => el)),
    };
  }
}
