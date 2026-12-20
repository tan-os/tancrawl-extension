import { DEFAULT_SETTINGS, type CaptureSettings, type ElementCapture, type StyleSummary } from "../../lib/shared/types";

export const fakeSummary: StyleSummary = {
  label: "div.card", tag: "div", width: 100, height: 50, display: "block", position: "relative", zIndex: "3", overflow: "visible",
  opacity: "1", cursor: "auto", boxSizing: "border-box", fontFamily: '"SF Pro Text", Helvetica, sans-serif', fontName: "SF Pro Text",
  fontWeight: "600", fontWeightName: "Semibold", fontStyle: "normal", fontSize: "17px", lineHeight: "25px", letterSpacing: "-0.374px",
  textAlign: "center", textTransform: "none", color: "rgb(29, 29, 31)", backgroundColor: "rgb(245, 245, 247)", backgroundImage: "none",
  borderRadius: "18px", borderStyle: "none", borderColor: "rgb(29, 29, 31)", boxShadow: "none", margin: ["0px", "0px", "0px", "0px"],
  padding: ["24px", "16px", "24px", "16px"], border: ["0px", "0px", "0px", "0px"], gap: "12px", flexDirection: "row",
  justifyContent: "normal", alignItems: "normal", gridTemplateColumns: "none", transition: "all 0s ease 0s", animation: "none",
};

export function settings(patch: Partial<CaptureSettings> = {}): CaptureSettings {
  return { ...DEFAULT_SETTINGS, ...patch, limits: { ...DEFAULT_SETTINGS.limits, ...(patch.limits ?? {}) } };
}

export function mount(html: string, css = ""): void {
  document.head.innerHTML = css ? `<style>${css}</style>` : "";
  document.body.innerHTML = html;
}

export function fakeCapture(patch: Partial<ElementCapture> = {}): ElementCapture {
  return {
    id: "abc12",
    rootClass: "wec-capture-abc12",
    pageUrl: "https://example.test/page",
    pageTitle: "Example",
    capturedAt: "2026-01-01T00:00:00.000Z",
    settings: settings(),
    element: {
      tagName: "div",
      classNames: ["card"],
      attributes: { class: "card" },
      selector: "div.card",
      selectorMatchCount: 1,
      hierarchy: ["body"],
      childCount: 1,
      nodeCount: 2,
      html: '<div class="card wec-capture-abc12"><img class="wec-n1" src="https://example.test/img/a.png?v=1&amp;x=2"></div>',
      rect: { x: 0, y: 0, width: 100, height: 50 },
      summary: fakeSummary,
    },
    styles: {
      computedCss: ".wec-capture-abc12 {\n  display: block;\n  background-image: url(\"https://example.test/img/bg.png\");\n}",
      sourceCss: ['/* source: https://example.test/a.css */\n.card { color: red; }'],
      sourceRules: [],
      interactionCss: "",
      customProperties: {},
      fontFaces: [],
      inaccessibleStylesheets: [],
      tailwindSuggestions: [],
      warnings: [],
    },
    assets: [
      { id: "a1", url: "https://example.test/img/a.png?v=1&x=2", type: "image", source: "img[src]", sameOrigin: true, selected: true, downloaded: false },
      { id: "a2", url: "https://example.test/img/bg.png", type: "image", source: "background-image", sameOrigin: true, selected: true, downloaded: false },
      { id: "a3", url: "https://cdn.other.test/x.png", type: "image", source: "background-image", sameOrigin: false, selected: true, downloaded: false },
    ],
    scripts: [],
    behavior: [],
    animations: [],
    keyframesCss: [],
    limitations: ["Example limitation"],
    ...patch,
  };
}
