// Shared data model for captures, settings and export.
// Everything here must be structured-clone / JSON safe because it crosses
// extension contexts (content script <-> service worker <-> UI).

import type { MotionCapture } from "./motion";

export type InteractionState = "normal" | "hover" | "focus" | "active";
export type HtmlMode = "minimal" | "contextual";

export interface CaptureSettings {
  htmlMode: HtmlMode;
  /** Number of ancestor levels to wrap around the element in contextual mode. */
  contextLevels: number;
  /** Include values typed into non-password form fields (opt-in). */
  includeFormValues: boolean;
  /** Export every computed property instead of the curated, deduplicated set. */
  includeAllComputed: boolean;
  /** Serialize open shadow roots as declarative shadow DOM. */
  captureShadowDom: boolean;
  /** Interaction states whose stylesheet rules are mapped into generated CSS. */
  interactionStates: InteractionState[];
  /** Show the floating toolbar on the page while inspecting. */
  showFloatingToolbar: boolean;
  limits: CaptureLimits;
}

export interface CaptureLimits {
  maxHtmlBytes: number;
  maxNodes: number;
  maxStyledNodes: number;
  maxRulesScanned: number;
  maxAssets: number;
  maxAssetBytes: number;
  maxTotalDownloadBytes: number;
}

/** Capture limits are disabled: every value is effectively infinite (JSON-safe, unlike Infinity). */
const NO_LIMIT = Number.MAX_SAFE_INTEGER;
export const UNLIMITED: CaptureLimits = {
  maxHtmlBytes: NO_LIMIT,
  maxNodes: NO_LIMIT,
  maxStyledNodes: NO_LIMIT,
  maxRulesScanned: NO_LIMIT,
  maxAssets: NO_LIMIT,
  maxAssetBytes: NO_LIMIT,
  maxTotalDownloadBytes: NO_LIMIT,
};

export const DEFAULT_SETTINGS: CaptureSettings = {
  htmlMode: "minimal",
  contextLevels: 1,
  includeFormValues: false,
  includeAllComputed: false,
  captureShadowDom: true,
  interactionStates: ["hover", "focus"],
  showFloatingToolbar: true,
  limits: UNLIMITED,
};

export interface ElementCapture {
  id: string;
  /** Generated root class, e.g. "wec-capture-k3j9a". */
  rootClass: string;
  pageUrl: string;
  pageTitle: string;
  capturedAt: string;
  /** Page viewport (CSS px) the element was laid out in. Absent in older captures. */
  viewport?: { width: number; height: number };
  /** Computed font-size of <html>, which `rem` units resolve against. Absent in older captures. */
  rootFontSize?: string;
  /** Whole-page captures only: horizontal overflow of the page viewport. */
  pageOverflowX?: "hidden" | "auto";
  /** Whole-page captures only: recorded script-driven animation. */
  motion?: MotionCapture;
  /** Attributes of <html>, exported when pageCss is. */
  pageAttributes?: Record<string, string>;
  settings: CaptureSettings;
  element: {
    tagName: string;
    id?: string;
    classNames: string[];
    attributes: Record<string, string>;
    selector: string;
    selectorMatchCount: number;
    /** Ancestor chain, outermost first, as short descriptors (e.g. "div#main.hero"). */
    hierarchy: string[];
    childCount: number;
    nodeCount: number;
    html: string;
    rect: { x: number; y: number; width: number; height: number };
    summary: StyleSummary;
  };
  styles: {
    /** Generated, scoped CSS reconstructed from computed styles. */
    computedCss: string;
    /** The page's readable stylesheets in full; replaces the generated CSS when motion is replayed. */
    pageCss?: string[];
    /** Accessible matching stylesheet rules, with origin comments. */
    sourceCss: string[];
    sourceRules: SourceRule[];
    /** Interaction-state rules re-scoped onto generated classes. */
    interactionCss: string;
    customProperties: Record<string, string>;
    fontFaces: string[];
    inaccessibleStylesheets: string[];
    tailwindSuggestions: string[];
    warnings: string[];
  };
  assets: CapturedAsset[];
  scripts: ScriptReference[];
  behavior: ObservedBehavior[];
  animations: CapturedAnimation[];
  keyframesCss: string[];
  limitations: string[];
}

/** Human-oriented summary of an element's resolved styles. */
export interface StyleSummary {
  label: string;
  tag: string;
  width: number;
  height: number;
  display: string;
  position: string;
  zIndex: string;
  overflow: string;
  opacity: string;
  cursor: string;
  boxSizing: string;
  fontFamily: string;
  fontName: string;
  fontWeight: string;
  fontWeightName: string;
  fontStyle: string;
  fontSize: string;
  lineHeight: string;
  letterSpacing: string;
  textAlign: string;
  textTransform: string;
  color: string;
  backgroundColor: string;
  backgroundImage: string;
  borderRadius: string;
  borderStyle: string;
  borderColor: string;
  boxShadow: string;
  /** top, right, bottom, left */
  margin: [string, string, string, string];
  padding: [string, string, string, string];
  border: [string, string, string, string];
  gap: string;
  flexDirection: string;
  justifyContent: string;
  alignItems: string;
  gridTemplateColumns: string;
  transition: string;
  animation: string;
}

export interface SourceRule {
  selector: string;
  cssText: string;
  /** Wrapping at-rule conditions, outermost first, e.g. ["@media (min-width: 734px)"]. */
  context: string[];
  stylesheet: string;
  /** Pseudo-classes such as :hover that were ignored when matching. */
  statePseudo: string[];
}

export type AssetType = "image" | "svg" | "font" | "video" | "audio" | "other";

export interface CapturedAsset {
  id: string;
  url: string;
  type: AssetType;
  /** Where the asset was referenced, e.g. "img[src]", "background-image". */
  source: string;
  sameOrigin: boolean;
  /** Suggested default for inclusion in the export. */
  selected: boolean;
  downloaded: boolean;
  localPath?: string;
  mimeType?: string;
  size?: number;
  warning?: string;
}

export interface ScriptReference {
  url?: string;
  inline: boolean;
  type?: string;
  async?: boolean;
  defer?: boolean;
  noModule?: boolean;
  integrity?: string;
  sameOrigin?: boolean;
  /** Whether the script is located inside the captured element. */
  insideCapture: boolean;
  /** Approximate length of inline script text (content is never captured). */
  inlineLength?: number;
  accessible: boolean;
  note?: string;
}

export interface ObservedBehavior {
  kind:
    | "inline-handler"
    | "link"
    | "button"
    | "form"
    | "form-control"
    | "disclosure"
    | "tabs"
    | "dialog"
    | "dismiss"
    | "javascript-url";
  /** Generated class of the element in the exported markup (if any). */
  target: string;
  description: string;
  /** For aria-controls style relationships, the referenced element id. */
  controls?: string;
}

export interface CapturedAnimation {
  source: "css" | "css-transition" | "web-animations-api" | "unknown";
  name?: string;
  /** Generated class of the animated element. */
  target?: string;
  duration?: number;
  delay?: number;
  iterations?: number | "infinite";
  direction?: string;
  fillMode?: string;
  easing?: string;
  playState?: string;
  currentTime?: number | null;
  keyframes?: Record<string, string | number | null>[];
  cssText?: string;
  /** Runtime values (currentTime, playState) may change during playback. */
  runtime: boolean;
  warning?: string;
}

/** Result of fetching an asset through the content script. */
export type AssetFetchResult =
  | { ok: true; url: string; mimeType: string; size: number; base64: string }
  | { ok: false; url: string; reason: string };

export interface ExportOptions {
  includeComputedCss: boolean;
  includeSourceCss: boolean;
  includeComponentJs: boolean;
  includeAnimations: boolean;
  downloadAssets: boolean;
  /** Asset ids chosen by the user. */
  selectedAssetIds: string[];
  /** External script URLs the user chose to include as reference copies. */
  selectedScriptUrls: string[];
  interactionNotes: string;
  tailwind: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  includeComputedCss: true,
  includeSourceCss: true,
  includeComponentJs: true,
  includeAnimations: true,
  downloadAssets: true,
  selectedAssetIds: [],
  selectedScriptUrls: [],
  interactionNotes: "",
  tailwind: false,
};

export interface TabInspectionState {
  active: boolean;
  hasSelection: boolean;
  stale: boolean;
  error?: string;
}

// ---------- Page-wide overview (Assets and Styles tabs) ----------

export type PageAssetType = "image" | "svg" | "icon" | "font" | "video" | "audio" | "other";

export interface PageAsset {
  /** Absolute http(s) URL, or "inline-svg:N" for inline <svg> markup. */
  url: string;
  type: PageAssetType;
  /** Where it was found, e.g. "img", "background-image", "@font-face", "network". */
  source: string;
  filename: string;
  sameOrigin: boolean;
  width?: number;
  height?: number;
  /** Decoded size from the Resource Timing API, when the server exposes it. */
  bytes?: number;
  /** Serialized markup for inline SVGs (untrusted; only rendered as an image). */
  svg?: string;
}

export type ColorUse = "text" | "background" | "border" | "fill" | "stroke" | "gradient" | "shadow";

export interface PageColor {
  /** #rrggbb, or #rrggbbaa when translucent. */
  hex: string;
  count: number;
  uses: ColorUse[];
}

export interface PageFontFile {
  url: string;
  /** From the @font-face rule ("" when the file was matched by name only). */
  weight: string;
  style: string;
  format?: string;
}

export interface PageFontFamily {
  family: string;
  count: number;
  weights: string[];
  /** Present in document.fonts with status "loaded" (a web font). */
  webFont: boolean;
  /** Font files for this family: from readable @font-face rules, else matched by file name. */
  files: PageFontFile[];
}

export interface PageTypeStyle {
  family: string;
  size: string;
  weight: string;
  lineHeight: string;
  letterSpacing: string;
  count: number;
  tags: string[];
  sample: string;
}

export interface PageMeta {
  title: string;
  url: string;
  lang: string;
  charset: string;
  description?: string;
  canonical?: string;
  viewport?: string;
  themeColor?: string;
  favicon?: string;
  robots?: string;
  author?: string;
  keywords?: string;
  generator?: string;
  /** Open Graph and Twitter card tags, keyed by property/name. */
  social: Record<string, string>;
  counts: { elements: number; images: number; links: number; stylesheets: number; scripts: number; iframes: number };
}

export interface PageInfo {
  meta: PageMeta;
  assets: PageAsset[];
  colors: PageColor[];
  typography: { families: PageFontFamily[]; styles: PageTypeStyle[] };
  collectedAt: string;
  ms: number;
}
