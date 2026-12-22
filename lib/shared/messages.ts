// Explicit, validated message schemas between extension contexts.
import type { AssetFetchResult, CaptureSettings, ElementCapture } from "./types";

/** Work the floating panel should start on load (e.g. clone once the side panel is gone). */
export type FloatAction = "clone" | "clone-cold";

/** UI (popup / side panel / command) -> service worker. */
export type BackgroundRequest =
  | { type: "wec/start"; tabId: number }
  | { type: "wec/stop"; tabId: number }
  | { type: "wec/toggle"; tabId: number }
  | { type: "wec/get-state"; tabId: number }
  | { type: "wec/page-info"; tabId: number }
  | { type: "wec/audit"; tabId: number }
  | { type: "wec/locate"; tabId: number; selector: string; inspect: boolean }
  | { type: "wec/float"; tabId: number; action?: FloatAction }
  | { type: "wec/dock"; tabId: number };

/** Service worker / UI -> content script. */
export type ContentRequest =
  | { type: "wec/content/start"; settings: CaptureSettings }
  | { type: "wec/content/stop" }
  | { type: "wec/content/pick" }
  | { type: "wec/content/parent" }
  | { type: "wec/content/child" }
  | { type: "wec/content/refresh"; settings: CaptureSettings }
  | { type: "wec/content/clear" }
  | { type: "wec/content/ping" }
  | { type: "wec/content/ancestor"; levels: number }
  | { type: "wec/content/prepare-shot" }
  | { type: "wec/content/end-shot" }
  | { type: "wec/content/capture-page"; settings: CaptureSettings; warm: boolean }
  | { type: "wec/content/fetch-asset"; url: string; maxBytes: number }
  | { type: "wec/content/page-info" }
  | { type: "wec/content/audit" }
  | { type: "wec/content/locate"; selector: string; inspect: boolean; settings: CaptureSettings }
  | { type: "wec/content/float"; src: string }
  | { type: "wec/content/unfloat" };

/** Content script -> service worker. */
export type ContentEvent =
  | { type: "wec/event/capture"; capture: ElementCapture }
  | { type: "wec/event/state"; active: boolean; hasSelection: boolean }
  | { type: "wec/event/stale" }
  | { type: "wec/event/error"; message: string };

export type Response<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

export type FetchAssetResponse = AssetFetchResult;

/** Viewport rectangle of the selected element, for cropping a tab screenshot. */
export interface ShotRect {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
}

const BACKGROUND_TYPES = new Set(["wec/start", "wec/stop", "wec/toggle", "wec/get-state", "wec/page-info", "wec/audit", "wec/locate", "wec/float", "wec/dock"]);
const CONTENT_TYPES = new Set([
  "wec/content/start",
  "wec/content/stop",
  "wec/content/pick",
  "wec/content/parent",
  "wec/content/child",
  "wec/content/refresh",
  "wec/content/clear",
  "wec/content/ping",
  "wec/content/ancestor",
  "wec/content/prepare-shot",
  "wec/content/end-shot",
  "wec/content/capture-page",
  "wec/content/fetch-asset",
  "wec/content/page-info",
  "wec/content/audit",
  "wec/content/locate",
  "wec/content/float",
  "wec/content/unfloat",
]);
const EVENT_TYPES = new Set(["wec/event/capture", "wec/event/state", "wec/event/stale", "wec/event/error"]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isSettings(v: unknown): v is CaptureSettings {
  return (
    isObject(v) &&
    (v.htmlMode === "minimal" || v.htmlMode === "contextual") &&
    typeof v.contextLevels === "number" &&
    typeof v.includeFormValues === "boolean" &&
    typeof v.includeAllComputed === "boolean" &&
    typeof v.captureShadowDom === "boolean" &&
    Array.isArray(v.interactionStates) &&
    isObject(v.limits)
  );
}

const isSelector = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 4096;

export function isBackgroundRequest(m: unknown): m is BackgroundRequest {
  if (!isObject(m) || typeof m.type !== "string" || !BACKGROUND_TYPES.has(m.type) || !Number.isInteger(m.tabId)) return false;
  if (m.type === "wec/locate") return isSelector(m.selector) && typeof m.inspect === "boolean";
  if (m.type === "wec/float") return m.action === undefined || m.action === "clone" || m.action === "clone-cold";
  return true;
}

export function isContentRequest(m: unknown): m is ContentRequest {
  if (!isObject(m) || typeof m.type !== "string" || !CONTENT_TYPES.has(m.type)) return false;
  switch (m.type) {
    case "wec/content/start":
    case "wec/content/refresh":
      return isSettings(m.settings);
    case "wec/content/capture-page":
      return isSettings(m.settings) && typeof m.warm === "boolean";
    case "wec/content/locate":
      return isSelector(m.selector) && typeof m.inspect === "boolean" && isSettings(m.settings);
    case "wec/content/fetch-asset":
      return typeof m.url === "string" && m.url.length < 8192 && typeof m.maxBytes === "number";
    case "wec/content/float":
      // Only this extension's own side panel page may be framed.
      return typeof m.src === "string" && m.src.startsWith(chrome.runtime.getURL("sidepanel.html"));
    case "wec/content/ancestor":
      return Number.isInteger(m.levels) && (m.levels as number) > 0 && (m.levels as number) < 100;
    default:
      return true;
  }
}

export function isContentEvent(m: unknown): m is ContentEvent {
  if (!isObject(m) || typeof m.type !== "string" || !EVENT_TYPES.has(m.type)) return false;
  switch (m.type) {
    case "wec/event/capture":
      return isCapture(m.capture);
    case "wec/event/state":
      return typeof m.active === "boolean" && typeof m.hasSelection === "boolean";
    case "wec/event/error":
      return typeof m.message === "string";
    default:
      return true;
  }
}

export function isCapture(v: unknown): v is ElementCapture {
  return (
    isObject(v) &&
    typeof v.id === "string" &&
    typeof v.rootClass === "string" &&
    typeof v.pageUrl === "string" &&
    isObject(v.element) &&
    typeof v.element.html === "string" &&
    isObject(v.styles) &&
    Array.isArray(v.assets) &&
    Array.isArray(v.scripts) &&
    Array.isArray(v.animations) &&
    Array.isArray(v.limitations)
  );
}

export const storageKeys = {
  settings: "settings",
  state: (tabId: number) => `state:${tabId}`,
  lastCaptureTab: "lastCaptureTab",
};
