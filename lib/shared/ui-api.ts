// Helpers shared by the popup and side panel (extension pages only).
import { getStoredCapture } from "./capture-store";
import { storageKeys, type BackgroundRequest, type ContentRequest, type Response, type ShotRect } from "./messages";
import { DEFAULT_SETTINGS, UNLIMITED, type AssetFetchResult, type CaptureSettings, type ElementCapture, type ExportOptions } from "./types";
import { prepareExport, zipExport, zipFileName, type ExportProgress } from "./export-runner";

export async function getActiveTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

export async function loadSettings(): Promise<CaptureSettings> {
  const stored = (await chrome.storage.local.get(storageKeys.settings))[storageKeys.settings] as Partial<CaptureSettings> | undefined;
  // Limits from older versions are ignored: captures are unlimited.
  return { ...DEFAULT_SETTINGS, ...stored, limits: UNLIMITED };
}

export async function saveSettings(settings: CaptureSettings): Promise<void> {
  await chrome.storage.local.set({ [storageKeys.settings]: settings });
}

export async function sendBackground(msg: BackgroundRequest): Promise<Response> {
  try {
    return (await chrome.runtime.sendMessage(msg)) as Response;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function sendContent<T = unknown>(tabId: number, msg: ContentRequest): Promise<Response<T>> {
  try {
    const r = (await chrome.tabs.sendMessage(tabId, msg)) as Response<T> | undefined;
    return r ?? { ok: false, error: "No response from the page." };
  } catch {
    return {
      ok: false,
      error: "The inspector is not running on this page (it may have navigated or reloaded). Start inspecting again.",
    };
  }
}

export async function loadCapture(tabId: number): Promise<ElementCapture | null> {
  try {
    return await getStoredCapture(tabId);
  } catch {
    return null;
  }
}

/**
 * Fetch an asset through the content script (page access rights), falling
 * back to an extension-context fetch (subject to CORS) if the page is gone.
 */
export function makeFetcher(tabId: number) {
  return async (url: string, maxBytes: number): Promise<AssetFetchResult> => {
    try {
      const r = (await chrome.tabs.sendMessage(tabId, { type: "wec/content/fetch-asset", url, maxBytes } satisfies ContentRequest)) as
        | AssetFetchResult
        | undefined;
      if (r) return r;
    } catch {
      // fall through
    }
    try {
      const res = await fetch(url, { credentials: "omit" });
      if (!res.ok) return { ok: false, url, reason: `HTTP ${res.status}` };
      const buf = await res.arrayBuffer();
      if (buf.byteLength > maxBytes) return { ok: false, url, reason: "Too large" };
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { ok: true, url, mimeType: res.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream", size: buf.byteLength, base64: btoa(bin) };
    } catch (e) {
      return { ok: false, url, reason: `Blocked or unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  };
}

/** Full export: fetch selected assets, build files, zip, download. */
export async function exportZip(
  tabId: number,
  capture: ElementCapture,
  options: ExportOptions,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal,
): Promise<{ filename: string; downloadId: number; assetsDownloaded: number; assetsFailed: number }> {
  const build = await prepareExport(capture, options, makeFetcher(tabId), capture.settings.limits, onProgress, signal);
  const blob = await zipExport(build, onProgress, signal);
  const url = URL.createObjectURL(blob);
  const filename = zipFileName(capture);
  try {
    const downloadId = await chrome.downloads.download({ url, filename, saveAs: false, conflictAction: "uniquify" });
    return {
      filename,
      downloadId,
      assetsDownloaded: build.assets.filter((a) => a.downloaded).length,
      assetsFailed: build.assets.filter((a) => a.selected && !a.downloaded && !a.url.startsWith("inline:")).length,
    };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/**
 * Screenshot the selected element: the content script scrolls it into view
 * and hides the overlay, the visible tab is captured (activeTab), then the
 * element's rectangle is cropped out and downloaded as PNG.
 */
export async function screenshotElement(
  tabId: number,
  capture: ElementCapture,
): Promise<{ ok: true; filename: string } | { ok: false; error: string }> {
  const prep = await sendContent<ShotRect>(tabId, { type: "wec/content/prepare-shot" });
  if (!prep.ok || !prep.data) return { ok: false, error: prep.ok ? "No element rectangle." : prep.error };
  const rect = prep.data;
  let dataUrl: string;
  try {
    const tab = await chrome.tabs.get(tabId);
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (e) {
    return { ok: false, error: `Could not capture the tab: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    await sendContent(tabId, { type: "wec/content/end-shot" });
  }
  if (rect.width < 1 || rect.height < 1) return { ok: false, error: "The element is not visible in the viewport." };
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const sx = Math.round(rect.x * rect.dpr);
  const sy = Math.round(rect.y * rect.dpr);
  const sw = Math.min(bitmap.width - sx, Math.round(rect.width * rect.dpr));
  const sh = Math.min(bitmap.height - sy, Math.round(rect.height * rect.dpr));
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d")!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const url = URL.createObjectURL(blob);
  const filename = zipFileName(capture).replace(/\.zip$/, ".png");
  try {
    await chrome.downloads.download({ url, filename, saveAs: false, conflictAction: "uniquify" });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return { ok: true, filename };
}

export async function copyText(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
    await navigator.clipboard.writeText(text);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
