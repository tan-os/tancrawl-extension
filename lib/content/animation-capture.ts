// Animation capture: computed CSS animation/transition properties and
// Web Animations API objects (getAnimations).
import type { CapturedAnimation } from "../shared/types";
import type { NodePair } from "./dom-capture";

/** Parse a CSS time list item ("0.3s", "200ms") to milliseconds. */
export function parseTime(v: string | undefined): number {
  if (!v) return 0;
  const t = v.trim();
  if (t.endsWith("ms")) return parseFloat(t);
  if (t.endsWith("s")) return parseFloat(t) * 1000;
  return parseFloat(t) || 0;
}

/** Split a comma-separated computed list, respecting parentheses (cubic-bezier(...)). */
export function splitList(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of v) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const at = (list: string[], i: number) => (list.length ? list[i % list.length] : undefined);

function kebab(p: string): string {
  return p === "cssFloat" ? "float" : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Generate a @keyframes rule from Web Animations keyframes. */
export function keyframesToCss(name: string, frames: Record<string, unknown>[]): string {
  const n = frames.length;
  const blocks = frames.map((f, i) => {
    const offset = typeof f.computedOffset === "number" ? f.computedOffset : typeof f.offset === "number" ? f.offset : n > 1 ? i / (n - 1) : 0;
    const decls = Object.entries(f)
      .filter(([k, v]) => !["offset", "computedOffset", "easing", "composite"].includes(k) && v != null && v !== "")
      .map(([k, v]) => `    ${kebab(k)}: ${String(v)};`);
    if (typeof f.easing === "string" && f.easing !== "linear") decls.push(`    animation-timing-function: ${f.easing};`);
    return `  ${+(offset * 100).toFixed(3)}% {\n${decls.join("\n")}\n  }`;
  });
  return `@keyframes ${name} {\n${blocks.join("\n")}\n}`;
}

function plainKeyframes(frames: ComputedKeyframe[]): Record<string, string | number | null>[] {
  return frames.map((f) => {
    const o: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(f)) if (typeof v === "string" || typeof v === "number" || v === null) o[k] = v;
    return o;
  });
}

export function captureAnimations(
  pairs: NodePair[],
  selected: Element,
  labelFor: (el: Element) => string,
  keyframes: Map<string, string>,
): { animations: CapturedAnimation[]; generatedKeyframes: string[]; limitations: string[] } {
  const animations: CapturedAnimation[] = [];
  const generatedKeyframes: string[] = [];
  const limitations: string[] = [];
  const win = selected.ownerDocument.defaultView!;
  let scrollDriven = false;

  for (const { orig } of pairs) {
    const cs = win.getComputedStyle(orig);
    const names = splitList(cs.animationName || "none");
    if (names.length && !(names.length === 1 && names[0] === "none")) {
      const durations = splitList(cs.animationDuration);
      const delays = splitList(cs.animationDelay);
      const iters = splitList(cs.animationIterationCount);
      const dirs = splitList(cs.animationDirection);
      const fills = splitList(cs.animationFillMode);
      const easings = splitList(cs.animationTimingFunction);
      names.forEach((name, i) => {
        if (name === "none") return;
        const it = at(iters, i);
        animations.push({
          source: "css",
          name,
          target: labelFor(orig),
          duration: parseTime(at(durations, i)),
          delay: parseTime(at(delays, i)),
          iterations: it === "infinite" ? "infinite" : Number(it ?? 1),
          direction: at(dirs, i),
          fillMode: at(fills, i),
          easing: at(easings, i),
          cssText: keyframes.get(name),
          runtime: false,
          warning: keyframes.has(name) ? undefined : "Keyframes not found in accessible stylesheets.",
        });
      });
      const timeline = cs.getPropertyValue("animation-timeline");
      if (timeline && timeline !== "auto") scrollDriven = true;
    }
    const props = splitList(cs.transitionProperty || "");
    const tdur = splitList(cs.transitionDuration || "");
    if (props.length && tdur.some((d) => parseTime(d) > 0)) {
      const tdel = splitList(cs.transitionDelay || "");
      const tease = splitList(cs.transitionTimingFunction || "");
      props.forEach((p, i) => {
        const d = parseTime(at(tdur, i));
        if (d <= 0 || p === "none") return;
        animations.push({
          source: "css-transition",
          name: p,
          target: labelFor(orig),
          duration: d,
          delay: parseTime(at(tdel, i)),
          easing: at(tease, i),
          runtime: false,
        });
      });
    }
  }

  // Web Animations API (includes running CSS animations/transitions).
  if (typeof selected.getAnimations === "function") {
    let n = 0;
    for (const anim of selected.getAnimations({ subtree: true })) {
      const effect = anim.effect as KeyframeEffect | null;
      const target = effect?.target ?? null;
      const timing = effect?.getTiming?.();
      const frames = effect?.getKeyframes ? plainKeyframes(effect.getKeyframes()) : undefined;
      const currentTime = typeof anim.currentTime === "number" ? anim.currentTime : null;
      const cssName = "animationName" in anim ? (anim as CSSAnimation).animationName : undefined;
      const transitionProp = "transitionProperty" in anim ? (anim as CSSTransition).transitionProperty : undefined;
      const label = target ? labelFor(target) : undefined;
      if (cssName) {
        const existing = animations.find((a) => a.source === "css" && a.name === cssName && a.target === label);
        if (existing) {
          Object.assign(existing, { playState: anim.playState, currentTime, keyframes: frames, runtime: true });
          continue;
        }
      }
      if (transitionProp) {
        const existing = animations.find((a) => a.source === "css-transition" && a.name === transitionProp && a.target === label);
        if (existing) {
          Object.assign(existing, { playState: anim.playState, currentTime, runtime: true });
          continue;
        }
      }
      const name = cssName ?? `wec-anim-${++n}`;
      const cssText = !cssName && frames?.length ? keyframesToCss(name, frames) : cssName ? keyframes.get(cssName) : undefined;
      if (!cssName && cssText) generatedKeyframes.push(`/* Generated from a Web Animations API animation on ${label ?? "unknown target"} */\n${cssText}`);
      const dur = timing?.duration;
      animations.push({
        source: cssName ? "css" : transitionProp ? "css-transition" : "web-animations-api",
        name: transitionProp ?? name,
        target: label,
        duration: typeof dur === "number" ? dur : undefined,
        delay: timing?.delay,
        iterations: timing?.iterations === Infinity ? "infinite" : timing?.iterations,
        direction: timing?.direction,
        fillMode: timing?.fill,
        easing: timing?.easing,
        playState: anim.playState,
        currentTime,
        keyframes: frames,
        cssText,
        runtime: true,
        warning:
          typeof DocumentTimeline !== "undefined" && anim.timeline && !(anim.timeline instanceof DocumentTimeline)
            ? "Uses a non-document timeline (e.g. scroll-driven)." : undefined,
      });
    }
  } else {
    limitations.push("This browser does not support element.getAnimations(); Web Animations API objects were not inspected.");
  }

  const media = selected.matches("canvas, video") ? [selected] : Array.from(selected.querySelectorAll("canvas, video"));
  if (media.some((m) => m.localName === "canvas"))
    limitations.push("Canvas/WebGL rendering and its animation are script-driven and cannot be reconstructed from CSS.");
  if (media.some((m) => m.localName === "video"))
    limitations.push("Video playback is exported as a media reference; frame-level animation is not reconstructed.");
  if (scrollDriven) limitations.push("Scroll-driven animations (animation-timeline) were detected; their timeline depends on the host page scroll.");
  limitations.push(
    "Animations driven by JavaScript (requestAnimationFrame, scroll listeners, frameworks) cannot be detected unless they use CSS or the Web Animations API.",
  );
  return { animations, generatedKeyframes, limitations };
}
