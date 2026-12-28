// Motion recording: the data model for script-driven animation observed on a
// page, its compaction into keyframe tracks, and the generated player.
// Only the *effects* on the DOM are recorded; page JavaScript is never copied.

/** [position, value]: interpolated from the previous key. Position is ms (intro) or scroll px. */
type LerpKey = [number, string | null];
/** [position, value, duration, delay]: crossing the position plays a timed change. */
type SnapKey = [number, string | null, number, number];
export type MotionKey = LerpKey | SnapKey;

export interface MotionTrack {
  /** Target: value of the element's data-wec-m attribute, or "html". */
  m: string;
  /** "s:<css property>", "a:<attribute>" or "t" (text content). */
  p: string;
  k: MotionKey[];
  /** Plays once: does not go back when scrolling up. */
  once?: 1;
}

export interface MotionCanvas {
  m: string;
  /** [scroll position, frame file name] */
  frames: [number, string][];
}

/** Changes a page makes on its own clock (a carousel, a progress bar), as one cycle. */
export interface MotionLoop {
  ms: number;
  tracks: MotionTrack[];
}

export interface MotionCapture {
  viewport: { width: number; height: number };
  /** Scroll range of the page when it was recorded. */
  scrollMax: number;
  intro: MotionTrack[];
  scroll: MotionTrack[];
  loops: MotionLoop[];
  canvases: MotionCanvas[];
  /** Videos the page started from script. */
  videos: string[];
  /** Canvas frames, by file name, as data URLs. */
  frames: Record<string, string>;
}

/** Apply `fn` to every recorded CSS value that refers to a file. */
export function mapMotionUrls(motion: MotionCapture, fn: (value: string) => string): MotionCapture {
  const track = (t: MotionTrack): MotionTrack =>
    t.p.startsWith("s:") && t.k.some((k) => k[1]?.includes("url("))
      ? { ...t, k: t.k.map((k): MotionKey => (k[1]?.includes("url(") ? ([k[0], fn(k[1]), ...k.slice(2)] as MotionKey) : k)) }
      : t;
  return { ...motion, intro: motion.intro.map(track), scroll: motion.scroll.map(track), loops: motion.loops.map((l) => ({ ...l, tracks: l.tracks.map(track) })) };
}

const NUMBER = /(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%|[a-z]*)/gi;

/** Interpolate two CSS values of the same shape, or null when they are not comparable. */
export function lerpValue(a: string | null, b: string | null, f: number): string | null {
  if (a === null || b === null || /#|url\(/i.test(a + b)) return null;
  const nb = [...b.matchAll(NUMBER)];
  const na = [...a.matchAll(NUMBER)];
  if (!na.length || na.length !== nb.length || a.replace(NUMBER, "0") !== b.replace(NUMBER, "0")) return null;
  for (let i = 0; i < na.length; i++) if (na[i]![2] !== nb[i]![2] && Number(na[i]![1]) !== 0 && Number(nb[i]![1]) !== 0) return null;
  let i = 0;
  return a.replace(NUMBER, (_m, n: string, unit: string) => {
    const other = nb[i++]!;
    const v = Number(n) + (Number(other[1]) - Number(n)) * f;
    return `${Math.round(v * 10000) / 10000}${Number(n) === 0 ? other[2] : unit}`;
  });
}

/** Largest numeric gap between two comparable values, relative to `scale`-sized units. */
function distance(a: string, b: string): number {
  const na = [...a.matchAll(NUMBER)];
  const nb = [...b.matchAll(NUMBER)];
  // Pixels tolerate more error than unitless factors such as opacity and scale.
  return Math.max(0, ...na.map((x, i) => Math.abs(Number(x[1]) - Number(nb[i]![1])) * (x[2] || nb[i]![2] ? 1 : 100)));
}

/** Split a style attribute into declarations (semicolons inside () and quotes are kept). */
export function parseStyle(text: string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of (text ?? "").matchAll(/((?:[^;("']|\((?:[^()"']|"[^"]*"|'[^']*'|\([^()]*\))*\)|"[^"]*"|'[^']*')+)/g)) {
    const at = m[0].indexOf(":");
    if (at > 0) out.set(m[0].slice(0, at).trim(), m[0].slice(at + 1).trim());
  }
  return out;
}

type Fn = [string, string[]];

function parseTransform(v: string): Fn[] | null {
  if (v === "none") return [];
  const seen = new Map<string, number>();
  const out: Fn[] = [];
  for (const m of v.matchAll(/([a-z0-9]+)\(([^()]*)\)/gi)) {
    let name = m[1]!;
    let args = m[2]!.split(",").map((s) => s.trim());
    if (name === "translate" && args.length === 1) args.push("0px");
    else if (name === "translateX") [name, args] = ["translate", [args[0]!, "0px"]];
    else if (name === "translateY") [name, args] = ["translate", ["0px", args[0]!]];
    else if (name === "translate3d" && parseFloat(args[2]!) === 0) [name, args] = ["translate", args.slice(0, 2)];
    else if (name === "scale" && args.length === 1) args.push(args[0]!);
    else if (name === "scaleX") [name, args] = ["scale", [args[0]!, "1"]];
    else if (name === "scaleY") [name, args] = ["scale", ["1", args[0]!]];
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    out.push([n ? `${name}#${n}` : name, args]);
  }
  return out.length || !v.trim() ? out : null;
}

/** Give every value of a track the same shape so neighbours can be interpolated. */
export function normalizeValues(prop: string, values: (string | null)[]): (string | null)[] {
  if (prop === "s:transform") {
    const lists = values.map((v) => (v === null || v.includes("matrix") ? null : parseTransform(v)));
    const longest = lists.reduce<Fn[]>((a, l) => (l && l.length > a.length ? l : a), []);
    const fits = (l: Fn[]) => {
      let i = 0;
      for (const [name] of l) {
        while (i < longest.length && longest[i]![0] !== name) i++;
        if (i++ >= longest.length) return false;
      }
      return true;
    };
    if (!longest.length || lists.some((l) => l && !fits(l))) return values;
    return values.map((v, i) => {
      const l = lists[i];
      if (!l) return v;
      const own = new Map(l);
      return longest
        .map(([name, args]) => {
          const identity = args.map((a) => (/^scale/.test(name) ? "1" : a.replace(/^-?[\d.e+-]+/, "0")));
          return `${name.split("#")[0]}(${(own.get(name) ?? identity).join(", ")})`;
        })
        .join(" ");
    });
  }
  if (prop === "s:clip-path")
    return values.map((v) => {
      const m = v && /^inset\(([^()]+)\)$/.exec(v);
      if (!m || m[1]!.includes("round")) return v;
      const [t, r = t, b = t, l = r] = m[1]!.trim().split(/\s+/);
      return `inset(${t} ${r} ${b} ${l})`;
    });
  if (values.some((v) => v?.startsWith("rgba(")))
    return values.map((v) => (v ? v.replace(/^rgb\(([^()/]+,[^()/]+,[^()/]+)\)$/, "rgba($1, 1)") : v));
  return values;
}

/** Drop keys that lie on the line between their neighbours. */
export function simplify(keys: LerpKey[]): LerpKey[] {
  if (keys.length < 3) return keys;
  const out: LerpKey[] = [keys[0]!];
  let from = 0;
  for (let i = 2; i <= keys.length; i++) {
    const a = keys[from]!;
    const end = keys[i];
    let straight = !!end;
    for (let j = from + 1; straight && j < i; j++) {
      const key = keys[j]!;
      if (a[1] === end![1] && key[1] === a[1]) continue;
      const mid = lerpValue(a[1], end![1], (key[0] - a[0]) / (end![0] - a[0] || 1));
      const same = mid !== null && key[1] !== null && lerpValue(mid, key[1], 0) !== null;
      straight = same && distance(mid!, key[1]!) < 0.4;
    }
    if (!straight) {
      out.push(keys[i - 1]!);
      from = i - 1;
    }
  }
  return out;
}

/**
 * Sampled points joined by a smooth curve instead of straight lines: scrubbed
 * animations are usually eased. Monotone cubic, so it never overshoots.
 */
export function smooth(keys: LerpKey[]): LerpKey[] {
  if (keys.length < 3) return keys;
  const numbers = keys.map((k) => [...(k[1] ?? "").matchAll(NUMBER)].map((m) => Number(m[1])));
  const slope = (i: number, c: number) => (numbers[i + 1]![c]! - numbers[i]![c]!) / (keys[i + 1]![0] - keys[i]![0] || 1);
  const tangent = (i: number, c: number) => {
    if (i === 0) return slope(0, c);
    if (i === keys.length - 1) return slope(i - 1, c);
    const a = slope(i - 1, c);
    const b = slope(i, c);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const out: LerpKey[] = [keys[0]!];
  for (let i = 0; i < keys.length - 1; i++) {
    const [ya, a] = keys[i]!;
    const [yb, b] = keys[i + 1]!;
    if (a !== b && yb - ya > 8) {
      const shape = lerpValue(a, b, 0);
      for (const f of shape === null ? [] : [0.25, 0.5, 0.75]) {
        let c = 0;
        const at = shape!.replace(NUMBER, (_m, _n: string, unit: string) => {
          const [p, q, h] = [numbers[i]![c]!, numbers[i + 1]![c]!, yb - ya];
          const v =
            (2 * f ** 3 - 3 * f ** 2 + 1) * p + (f ** 3 - 2 * f ** 2 + f) * h * tangent(i, c) +
            (3 * f ** 2 - 2 * f ** 3) * q + (f ** 3 - f ** 2) * h * tangent(i + 1, c);
          c++;
          return `${Math.round(v * 10000) / 10000}${unit}`;
        });
        out.push([Math.round(ya + (yb - ya) * f), at]);
      }
    }
    out.push([yb, b]);
  }
  return out;
}

/** Is `mid` far from the straight line between its neighbours? */
export function bends(prop: string, a: ScrollSample, mid: ScrollSample, b: ScrollSample): boolean {
  if (a.v === mid.v || mid.v === b.v) return false;
  const [va, vm, vb] = normalizeValues(prop, [a.v, mid.v, b.v]);
  const line = lerpValue(va!, vb!, (mid.y - a.y) / (b.y - a.y || 1));
  return line !== null && lerpValue(line, vm!, 0) !== null && distance(line, vm!) > 12;
}

export interface ScrollSample {
  y: number;
  v: string | null;
  /** When, after arriving at y, the element started changing and for how long (ms). */
  delay: number;
  duration: number;
  /** The element was pinned or released here: apply at once. */
  hard?: boolean;
}

/**
 * Turn values sampled along the scroll range into keys. A value that keeps
 * changing with the scroll position is scrubbed (interpolated). A change
 * confined to one sampling interval was triggered there and plays over time.
 */
export function scrollKeys(prop: string, samples: ScrollSample[]): MotionKey[] {
  const values = normalizeValues(prop, samples.map((s) => s.v));
  const changed = (i: number) => i > 0 && i < values.length && values[i] !== values[i - 1];
  if (!values.some((_, i) => changed(i))) return [];
  const keys: MotionKey[] = [];
  let run: LerpKey[] = [[samples[0]!.y, values[0]!]];
  const flush = () => {
    keys.push(...(run.length > 1 && run[0]![1] === run[1]![1] && run.length === 2 ? run.slice(0, 1) : simplify(smooth(run))));
    run = [];
  };
  for (let i = 1; i < samples.length; i++) {
    const s = samples[i]!;
    const prev = samples[i - 1]!;
    const comparable = values[i] === values[i - 1] || (prop !== "t" && lerpValue(values[i - 1]!, values[i]!, 0.5) !== null);
    const alone = changed(i) && !changed(i - 1) && !changed(i + 1);
    if (comparable && !alone && !(s.hard && changed(i))) {
      run.push([s.y, values[i]!]);
      continue;
    }
    flush();
    const at = s.hard ? s.y : Math.round((prev.y + s.y) / 2);
    const timed = alone && !s.hard && s.duration >= 60;
    keys.push([at, values[i]!, timed ? Math.round(s.duration) : 0, timed ? Math.round(s.delay) : 0]);
    run = [[s.y, values[i]!]];
  }
  flush();
  // A plain key repeating the value just set adds nothing.
  return keys.filter((k, i) => {
    const before = keys[i - 1];
    const after = keys[i + 1];
    return !(before && k.length === 2 && before[1] === k[1] && (!after || after.length === 4));
  });
}

/** Keys for a value observed over time while the page loaded. */
export function introKeys(prop: string, events: [number, string | null][]): MotionKey[] {
  const values = normalizeValues(prop, events.map((e) => e[1]));
  const keys = events.map(([t], i): LerpKey => [Math.round(t), values[i]!]);
  // Hold the old value until just before a change that follows a pause.
  const held: LerpKey[] = [];
  keys.forEach((k, i) => {
    const prev = keys[i - 1];
    if (prev && k[0] - prev[0] > 60) held.push([k[0] - 16, prev[1]]);
    held.push(k);
  });
  return simplify(held);
}

// ---------------------------------------------------------------------------
// Generated player
// ---------------------------------------------------------------------------

const PLAYER = `(() => {
  const NUM = /(-?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?)(%|[a-z]*)/gi;
  const cache = new Map();
  // Interpolate two CSS values of the same shape; otherwise keep the first until the end.
  const mix = (a, b, f) => {
    if (a === b || f <= 0) return a;
    if (f >= 1) return b;
    const id = a + "\\u0000" + b;
    let c = cache.get(id);
    if (c === undefined) {
      c = null;
      if (a !== null && b !== null && !/#|url\\(/i.test(a + b)) {
        const x = [...a.matchAll(NUM)], y = [...b.matchAll(NUM)];
        if (x.length && x.length === y.length && a.replace(NUM, "0") === b.replace(NUM, "0") &&
            x.every((m, i) => m[2] === y[i][2] || +m[1] === 0 || +y[i][1] === 0))
          c = { text: a.split(NUM).filter((_, i) => i % 3 === 0), n: x.map((m, i) => [+m[1], +y[i][1], +m[1] === 0 ? y[i][2] : m[2]]) };
      }
      if (cache.size > 20000) cache.clear();
      cache.set(id, c);
    }
    if (!c) return a;
    return c.text.map((t, i) => (c.n[i] ? t + +(c.n[i][0] + (c.n[i][1] - c.n[i][0]) * f).toFixed(4) + c.n[i][2] : t)).join("");
  };
  const ease = (f) => 1 - (1 - f) ** 3;
  const find = (m) => (m === "html" ? document.documentElement : document.querySelector('[data-wec-m="' + m + '"]'));
  const write = (t, v) => {
    if (t.now === v) return;
    t.now = v;
    const { el, name } = t;
    if (t.kind === "s") {
      if (v === null) el.style.removeProperty(name);
      else {
        const bang = /\\s*!important$/.test(v);
        el.style.setProperty(name, bang ? v.replace(/\\s*!important$/, "") : v, bang ? "important" : "");
      }
    } else if (t.kind === "t") el.textContent = v || "";
    else if (name === "class") {
      const own = [...el.classList].filter((c) => c.startsWith("wec-"));
      el.setAttribute("class", [v || "", ...own].join(" "));
    } else if (v === null) el.removeAttribute(name);
    else el.setAttribute(name, v);
  };
  const load = (list) => list.map((t) => ({ ...t, el: find(t.m), kind: t.p[0], name: t.p.slice(2), i: -1, now: undefined, tween: null })).filter((t) => t.el);
  const indexAt = (k, pos) => {
    let lo = 0, hi = k.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (k[mid][0] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const valueAt = (k, i, pos) => {
    const a = k[i], b = k[i + 1];
    if (!b || b.length === 4 || pos <= a[0]) return a[1];
    return mix(a[1], b[1], (pos - a[0]) / (b[0] - a[0]));
  };

  const scroll = load(MOTION.scroll);
  const intro = load(MOTION.intro);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const loops = MOTION.loops.map((l) => ({ ms: l.ms, tracks: load(l.tracks), at: 0, last: null, seen: new Set() }));
  let furthest = 0;
  let queued = false;
  let introStart = null;
  const introOn = new Set();
  const key = (t) => t.m + "|" + t.p;

  // The recording is mapped onto this window's scroll range.
  const position = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    return max > 0 && Math.abs(max - MOTION.scrollMax) > 2 ? (scrollY * MOTION.scrollMax) / max : scrollY;
  };
  const request = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(frame);
    }
  };
  const renderScroll = (time, instant) => {
    const y = position();
    furthest = Math.max(furthest, y);
    let busy = false;
    for (const t of scroll) {
      const pos = t.once ? furthest : y;
      const i = indexAt(t.k, pos);
      const target = valueAt(t.k, i, pos);
      if (i !== t.i) {
        const crossed = t.k[Math.max(i, t.i)];
        const timed = !instant && t.i >= 0 && crossed.length === 4 && crossed[2] > 0;
        t.tween = timed ? { from: t.now === undefined ? target : t.now, start: time + crossed[3], ms: crossed[2] } : null;
        t.i = i;
      }
      // Until the page is scrolled, the intro owns the values it animates.
      if (introOn.has(key(t)) && y < 2) continue;
      introOn.delete(key(t));
      if (!t.tween) {
        write(t, target);
        continue;
      }
      const f = (time - t.tween.start) / t.tween.ms;
      if (f >= 1) {
        t.tween = null;
        write(t, target);
        continue;
      }
      busy = true;
      if (f <= 0) continue;
      const mixed = mix(t.tween.from, target, ease(f));
      // Values that cannot be blended: appear at the start, disappear at the end.
      const hides = /^(hidden|none)$/.test(target || "");
      write(t, mixed === t.tween.from && !hides ? target : mixed);
    }
    drawCanvases(y);
    return busy;
  };
  const renderIntro = (time) => {
    if (introStart === null) introStart = time;
    let busy = false;
    for (const t of intro) {
      if (!introOn.has(key(t))) continue;
      const pos = time - introStart;
      const i = indexAt(t.k, pos);
      write(t, valueAt(t.k, i, pos));
      if (i < t.k.length - 1) busy = true;
      else introOn.delete(key(t));
    }
    return busy;
  };
  // Carousels and other timers: advance only while they are on screen.
  const renderLoops = (time) => {
    let busy = false;
    for (const l of loops) {
      if (!l.seen.size || reduced) {
        l.last = null;
        continue;
      }
      if (l.last !== null) l.at = (l.at + time - l.last) % l.ms;
      l.last = time;
      for (const t of l.tracks) write(t, valueAt(t.k, indexAt(t.k, l.at), l.at));
      busy = true;
    }
    return busy;
  };
  function frame(time) {
    queued = false;
    const c = renderLoops(time);
    const a = introOn.size ? renderIntro(time) : false;
    const b = renderScroll(time, false);
    if (a || b || c) request();
  }

  // Canvases drawn from recorded frames.
  const canvases = MOTION.canvases.map((c) => ({ ...c, el: find(c.m), images: [], shown: null })).filter((c) => c.el && c.el.getContext);
  const drawCanvases = (y) => {
    for (const c of canvases) {
      let i = 0;
      while (i < c.frames.length - 1 && c.frames[i + 1][0] <= y) i++;
      if (i < c.frames.length - 1 && c.frames[i + 1][0] - y < y - c.frames[i][0]) i++;
      const image = c.images[i];
      if (!image || !image.complete || !image.naturalWidth || c.shown === i) continue;
      const g = c.el.getContext("2d");
      g.clearRect(0, 0, c.el.width, c.el.height);
      g.drawImage(image, 0, 0, c.el.width, c.el.height);
      c.shown = i;
    }
  };
  for (const c of canvases)
    c.images = c.frames.map(([, file]) => {
      const image = new Image();
      image.onload = request;
      image.src = "animation/frames/" + file;
      return image;
    });

  // Videos the page started itself: play them while they are on screen.
  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) target.play().catch(() => {});
      else target.pause();
    }
  });
  for (const m of MOTION.videos) {
    const video = find(m);
    if (!video || !video.play) continue;
    video.muted = true;
    video.playsInline = true;
    watch.observe(video);
  }

  for (const l of loops) {
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) l.seen[e.isIntersecting ? "add" : "delete"](e.target);
      request();
    });
    // A hairline or an empty box may never count as visible; its parent does.
    for (const t of l.tracks) seen.observe(t.el.parentElement || t.el);
  }

  if (!reduced && scrollY < 2)
    for (const t of intro) {
      introOn.add(key(t));
      write(t, t.k[0][1]);
    }
  renderScroll(performance.now(), true);
  addEventListener("scroll", request, { passive: true });
  addEventListener("resize", request);
  if (introOn.size) request();
})();
`;

/** Values set once while loading are setup (e.g. a slider sizing itself), not animation. */
export function isSetupOnly(m: Pick<MotionCapture, "intro" | "scroll" | "loops" | "canvases" | "videos">): boolean {
  if (m.scroll.length || m.loops.length || m.canvases.length || m.videos.length) return false;
  // One class or attribute change may start a CSS transition; one style change is just a new value.
  return m.intro.every((t) => t.p === "t" || (t.p.startsWith("s:") && new Set(t.k.map((k) => k[1])).size < 3));
}

/** Do the recorded positions only make sense in the window size they were recorded in? */
export function needsViewport(m: MotionCapture): boolean {
  if (m.canvases.length) return true;
  return m.scroll.some((t) => {
    if (t.p === "s:position") return true;
    return t.p.startsWith("s:") && t.k.some((k, i) => i > 0 && k.length === 2 && k[1] !== t.k[i - 1]![1] && /px/.test(k[1] ?? ""));
  });
}

export function hasMotion(m: MotionCapture | undefined): m is MotionCapture {
  return !!m && (m.intro.length > 0 || m.scroll.length > 0 || m.loops.length > 0 || m.canvases.length > 0 || m.videos.length > 0);
}

/**
 * animation/viewport.js, loaded first: recorded positions belong to the window
 * size they were recorded in, so any other window gets scaled.html instead.
 */
export function generateViewportJs(motion: MotionCapture, banner: string): string {
  const { width, height } = motion.viewport;
  return `${banner}
(() => {
  const fits = () => Math.abs(innerWidth / ${width} - 1) <= 0.01 && Math.abs(innerHeight / ${height} - 1) <= 0.01;
  const check = () => fits() || location.replace("scaled.html");
  if (window.name === "wec-stage") return;
  check();
  let timer;
  addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(check, 300);
  });
})();
`;
}

/** scaled.html: the clone in a frame of the recorded window size, scaled to fit. */
export function generateScaledHtml(motion: MotionCapture, title: string): string {
  const { width, height } = motion.viewport;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <!-- Shows index.html at the window size its animation was recorded in (${width}x${height}). -->
  <style>
    body { margin: 0; height: 100vh; overflow: hidden; background: #111; }
    iframe { position: absolute; width: ${width}px; height: ${height}px; border: 0; transform-origin: 0 0; }
  </style>
</head>
<body>
<iframe name="wec-stage" src="index.html" title="${title}" allow="autoplay"></iframe>
<script>
  const frame = document.querySelector("iframe");
  const place = () => {
    const scale = Math.min(innerWidth / ${width}, innerHeight / ${height});
    frame.style.transform = "scale(" + scale + ")";
    frame.style.left = (innerWidth - ${width} * scale) / 2 + "px";
    frame.style.top = (innerHeight - ${height} * scale) / 2 + "px";
  };
  addEventListener("resize", place);
  place();
</script>
</body>
</html>
`;
}

/** animation/motion.js: the recorded tracks and the player for them. */
export function generateMotionJs(motion: MotionCapture, banner: string): string {
  // One track per line keeps the file readable without bloating it.
  const lines = (list: unknown[]) => (list.length ? `[\n${list.map((t) => `    ${JSON.stringify(t)}`).join(",\n")}\n  ]` : "[]");
  return `${banner}
const MOTION = {
  viewport: ${JSON.stringify(motion.viewport)},
  scrollMax: ${motion.scrollMax},
  intro: ${lines(motion.intro)},
  scroll: ${lines(motion.scroll)},
  loops: ${lines(motion.loops)},
  canvases: ${lines(motion.canvases)},
  videos: ${JSON.stringify(motion.videos)},
};

${PLAYER}`;
}
