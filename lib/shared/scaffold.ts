// Generated JavaScript scaffolds. Output is always labelled as generated
// reconstruction code; it is never presented as the site's original source.
import type { CapturedAnimation, ElementCapture } from "./types";
import { generateMotionJs, generateViewportJs, type MotionCapture } from "./motion";
import { escapeComment } from "./sanitization";

export const GENERATED_JS_BANNER = "GENERATED RECONSTRUCTION CODE";

function banner(capture: ElementCapture, what: string): string {
  return `/*
 * ${GENERATED_JS_BANNER} — Web Element Capture
 *
 * ${what}
 * This is NOT the original JavaScript of ${escapeComment(capture.pageUrl)}.
 * It was generated from the captured DOM structure and may differ from the
 * site's real behavior. Review before use.
 */`;
}

/** Inferred behavior patterns present in the capture. */
export function inferPatterns(capture: ElementCapture): Set<"disclosure" | "tabs" | "dismiss" | "dialog"> {
  const kinds = new Set<"disclosure" | "tabs" | "dismiss" | "dialog">();
  for (const b of capture.behavior) {
    if (b.kind === "disclosure" && b.controls) kinds.add("disclosure");
    if (b.kind === "tabs" && b.controls) kinds.add("tabs");
    if (b.kind === "dismiss") kinds.add("dismiss");
    if (b.kind === "dialog") kinds.add("dialog");
  }
  return kinds;
}

/**
 * Build component.js, or null when there is nothing meaningful to emit
 * (no inferred behavior and no user interaction notes).
 */
export function generateComponentJs(capture: ElementCapture, interactionNotes: string): string | null {
  const patterns = inferPatterns(capture);
  const notes = interactionNotes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!patterns.size && !notes.length) return null;

  const sections: string[] = [];
  if (patterns.has("disclosure"))
    sections.push(`  // Disclosure toggles inferred from aria-expanded + aria-controls.
  root.querySelectorAll("[aria-expanded][aria-controls]").forEach((toggle) => {
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    if (!panel) return;
    panel.hidden = toggle.getAttribute("aria-expanded") !== "true";
    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
    });
  });`);
  if (patterns.has("tabs"))
    sections.push(`  // Tabs inferred from role="tab" + aria-controls.
  const tabs = Array.from(root.querySelectorAll('[role="tab"][aria-controls]'));
  const select = (tab) => {
    tabs.forEach((t) => {
      const selected = t === tab;
      t.setAttribute("aria-selected", String(selected));
      t.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(t.getAttribute("aria-controls"));
      if (panel) panel.hidden = !selected;
    });
  };
  tabs.forEach((tab) => tab.addEventListener("click", () => select(tab)));`);
  if (patterns.has("dismiss"))
    sections.push(`  // Dismiss controls inferred from close/dismiss labels.
  root.querySelectorAll('[aria-label*="close" i], [aria-label*="dismiss" i]').forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const container = button.closest('dialog, [role="dialog"], [role="alert"]') || root;
      if (container instanceof HTMLDialogElement) container.close();
      else container.hidden = true;
    });
  });`);
  if (patterns.has("dialog"))
    sections.push(`  // Dialog openers inferred from aria-haspopup="dialog" + aria-controls.
  root.querySelectorAll('[aria-haspopup="dialog"][aria-controls]').forEach((opener) => {
    opener.addEventListener("click", () => {
      const dialog = document.getElementById(opener.getAttribute("aria-controls"));
      if (dialog instanceof HTMLDialogElement) dialog.showModal();
    });
  });
  // TODO: wire any other dialog openers; the original trigger could not be inferred.`);

  const todo = notes.length
    ? `\n  // TODO — user-recorded interaction notes (behavior not inferred automatically):\n${notes
        .map((n) => `  // - ${escapeComment(n)}`)
        .join("\n")}`
    : "";

  return `${banner(capture, "Approximates simple behavior observed in the captured markup.")}
(() => {
  const root = document.querySelector(${JSON.stringify(`.${capture.rootClass}`)});
  if (!root) return;
${sections.join("\n\n")}${todo}
})();
`;
}

/** Replay of recorded script-driven animation (see motion.ts). */
export function generateMotionScript(capture: ElementCapture, motion: MotionCapture): string {
  return generateMotionJs(motion, banner(capture, "Replays animation recorded on the page: while it loaded, and along the scroll range."));
}

/** Sends windows of another size to scaled.html. */
export function generateViewportScript(capture: ElementCapture, motion: MotionCapture): string {
  return generateViewportJs(motion, banner(capture, "Opens scaled.html when the window is not the size the animation was recorded in. Remove it to lay the page out natively."));
}

/** Replay definitions for Web Animations API animations that have no CSS source. */
export function generateWebAnimationsJs(capture: ElementCapture): string | null {
  const defs = capture.animations.filter(
    (a): a is CapturedAnimation & { keyframes: NonNullable<CapturedAnimation["keyframes"]> } =>
      a.source === "web-animations-api" && !!a.keyframes?.length && !!a.target?.startsWith("."),
  );
  if (!defs.length) return null;
  const data = defs.map((a) => ({
    target: a.target,
    keyframes: a.keyframes.map((k) => Object.fromEntries(Object.entries(k).filter(([key]) => key !== "computedOffset"))),
    timing: {
      duration: a.duration ?? 0,
      delay: a.delay ?? 0,
      iterations: a.iterations === "infinite" ? "Infinity" : (a.iterations ?? 1),
      direction: a.direction ?? "normal",
      fill: a.fillMode ?? "none",
      easing: a.easing ?? "linear",
    },
    capturedPlayState: a.playState,
    capturedCurrentTime: a.currentTime,
  }));
  return `${banner(capture, "Replays Web Animations API animations detected on the page (runtime snapshot values).")}
const WEC_ANIMATIONS = ${JSON.stringify(data, null, 2)};

(() => {
  const root = document.querySelector(${JSON.stringify(`.${capture.rootClass}`)});
  if (!root) return;
  for (const def of WEC_ANIMATIONS) {
    const target = root.matches(def.target) ? root : root.querySelector(def.target);
    if (!target) continue;
    const timing = { ...def.timing, iterations: def.timing.iterations === "Infinity" ? Infinity : def.timing.iterations };
    target.animate(def.keyframes, timing);
  }
})();
`;
}
