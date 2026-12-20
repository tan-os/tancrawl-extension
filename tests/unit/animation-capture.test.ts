import { describe, expect, it } from "vitest";
import { captureAnimations, keyframesToCss, parseTime, splitList } from "../../lib/content/animation-capture";
import { captureDom } from "../../lib/content/dom-capture";
import { mount, settings } from "./helpers";

describe("animation helpers", () => {
  it("parses times and lists", () => {
    expect(parseTime("0.3s")).toBe(300);
    expect(parseTime("150ms")).toBe(150);
    expect(splitList("cubic-bezier(0.4, 0, 0.2, 1), ease")).toEqual(["cubic-bezier(0.4, 0, 0.2, 1)", "ease"]);
  });
  it("converts Web Animations keyframes to CSS", () => {
    const css = keyframesToCss("wec-anim-1", [
      { offset: 0, opacity: "0", transform: "translateY(10px)", easing: "ease-out", computedOffset: 0 },
      { offset: 1, opacity: "1", transform: "none", easing: "linear", computedOffset: 1 },
    ]);
    expect(css).toContain("@keyframes wec-anim-1");
    expect(css).toContain("0% {");
    expect(css).toContain("transform: translateY(10px);");
    expect(css).toContain("animation-timing-function: ease-out;");
    expect(css).toContain("100% {");
  });
});

describe("captureAnimations", () => {
  it("captures CSS animations and transitions with accessible keyframes", () => {
    mount(
      `<div id="c" class="spin"><button class="btn">b</button></div>`,
      `.spin { animation-name: spin; animation-duration: 2s; animation-iteration-count: infinite; animation-timing-function: linear; animation-delay: 0s; animation-direction: normal; animation-fill-mode: none; }
       .btn { transition-property: opacity; transition-duration: 0.2s; transition-delay: 0s; transition-timing-function: ease; }`,
    );
    const el = document.getElementById("c")!;
    const dom = captureDom(el, settings());
    const kf = new Map([["spin", "@keyframes spin { to { transform: rotate(1turn); } }"]]);
    const r = captureAnimations(dom.pairs, el, (e) => e.className, kf);
    const css = r.animations.find((a) => a.source === "css");
    expect(css).toMatchObject({ name: "spin", duration: 2000, iterations: "infinite", cssText: kf.get("spin") });
    const tr = r.animations.find((a) => a.source === "css-transition");
    expect(tr).toMatchObject({ name: "opacity", duration: 200, target: "btn" });
    expect(r.limitations.join(" ")).toMatch(/getAnimations|JavaScript/);
  });

  it("records Web Animations API animations with keyframes and runtime state", () => {
    mount(`<div id="c"><span class="dot"></span></div>`);
    const el = document.getElementById("c")!;
    const dot = el.querySelector(".dot")!;
    const fake = {
      playState: "running",
      currentTime: 120,
      timeline: null,
      effect: {
        target: dot,
        getTiming: () => ({ duration: 800, delay: 0, iterations: Infinity, direction: "alternate", fill: "both", easing: "ease-in-out" }),
        getKeyframes: () => [
          { offset: 0, computedOffset: 0, easing: "linear", composite: "auto", opacity: "0" },
          { offset: 1, computedOffset: 1, easing: "linear", composite: "auto", opacity: "1" },
        ],
      },
    };
    (el as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [fake];
    const dom = captureDom(el, settings());
    const r = captureAnimations(dom.pairs, el, (e) => `.${e.className}`, new Map());
    const a = r.animations[0];
    expect(a).toMatchObject({ source: "web-animations-api", target: ".dot", duration: 800, iterations: "infinite", playState: "running", currentTime: 120, runtime: true });
    expect(a!.keyframes).toHaveLength(2);
    expect(r.generatedKeyframes[0]).toContain("@keyframes wec-anim-1");
  });
});
