// Runs an export: fetches selected assets (bounded, small concurrency pool),
// assembles files and generates the ZIP.
import JSZip from "jszip";
import type { AssetFetchResult, CaptureLimits, ElementCapture, ExportOptions } from "./types";
import { EXPORT_ROOT, buildExportFiles, type DownloadedFile, type ExportBuild } from "./export-format";
import { assetFileName, safeFileName } from "./sanitization";

export type AssetFetcher = (url: string, maxBytes: number) => Promise<AssetFetchResult>;

export interface ExportProgress {
  phase: "assets" | "scripts" | "zip" | "done";
  done: number;
  total: number;
  message: string;
}

export class ExportCancelled extends Error {
  constructor() {
    super("Export cancelled.");
  }
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pool<T>(items: T[], size: number, fn: (item: T, i: number) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      if (signal?.aborted) throw new ExportCancelled();
      const i = next++;
      await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
}

export async function prepareExport(
  capture: ElementCapture,
  options: ExportOptions,
  fetcher: AssetFetcher,
  limits: CaptureLimits,
  onProgress: (p: ExportProgress) => void = () => {},
  signal?: AbortSignal,
): Promise<ExportBuild> {
  const used = new Set<string>();
  const downloads: DownloadedFile[] = [];
  const failures = new Map<string, string>();
  let totalBytes = 0;

  const wanted = options.downloadAssets
    ? capture.assets.filter((a) => options.selectedAssetIds.includes(a.id) && /^https?:/.test(a.url))
    : [];
  let done = 0;
  onProgress({ phase: "assets", done, total: wanted.length, message: `Downloading ${wanted.length} asset(s)…` });
  await pool(
    wanted,
    4,
    async (asset, i) => {
      const res = await fetcher(asset.url, limits.maxAssetBytes);
      if (signal?.aborted) throw new ExportCancelled();
      if (res.ok) {
        if (totalBytes + res.size > limits.maxTotalDownloadBytes) {
          failures.set(asset.url, "Skipped: total download size limit reached.");
        } else {
          totalBytes += res.size;
          downloads.push({
            url: asset.url,
            localPath: `assets/${assetFileName(asset.url, res.mimeType, used, i)}`,
            data: fromBase64(res.base64),
            mimeType: res.mimeType,
          });
        }
      } else failures.set(asset.url, `Not downloaded: ${res.reason}. The original URL is kept.`);
      onProgress({ phase: "assets", done: ++done, total: wanted.length, message: `Assets ${done}/${wanted.length}` });
    },
    signal,
  );

  const scriptDownloads: DownloadedFile[] = [];
  const scripts = options.selectedScriptUrls;
  for (let i = 0; i < scripts.length; i++) {
    const scriptUrl = scripts[i]!;
    if (signal?.aborted) throw new ExportCancelled();
    onProgress({ phase: "scripts", done: i, total: scripts.length, message: `Script references ${i + 1}/${scripts.length}` });
    const res = await fetcher(scriptUrl, limits.maxAssetBytes);
    if (res.ok) {
      const name = safeFileName(new URL(scriptUrl).pathname.split("/").pop()?.replace(/\.js$/, "") ?? "", `script-${i + 1}`);
      let path = `scripts/reference/${name}.js`;
      for (let n = 2; scriptDownloads.some((s) => s.localPath === path); n++) path = `scripts/reference/${name}-${n}.js`;
      scriptDownloads.push({ url: scriptUrl, localPath: path, data: fromBase64(res.base64), mimeType: res.mimeType });
    } else failures.set(scriptUrl, res.reason);
  }

  return buildExportFiles(capture, options, downloads, scriptDownloads, failures);
}

export async function zipExport(
  build: ExportBuild,
  onProgress: (p: ExportProgress) => void = () => {},
  signal?: AbortSignal,
): Promise<Blob> {
  const zip = new JSZip();
  const folder = zip.folder(EXPORT_ROOT)!;
  for (const [path, content] of Object.entries(build.files)) folder.file(path, content);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }, (meta) => {
    if (signal?.aborted) return;
    onProgress({ phase: "zip", done: Math.round(meta.percent), total: 100, message: `Compressing ${Math.round(meta.percent)}%` });
  });
  if (signal?.aborted) throw new ExportCancelled();
  onProgress({ phase: "done", done: 1, total: 1, message: "ZIP ready" });
  return blob;
}

/**
 * Download name for a whole-page clone: the page title plus ".tancrawl".
 * Still a ZIP, so the .zip extension stays last. Characters that file
 * systems reject are replaced; letters of any script are kept.
 */
export function cloneFileName(capture: ElementCapture): string {
  const clean = (s: string) =>
    Array.from(
      s
        .normalize("NFC")
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
        .replace(/\s*[<>:"/\\|?*]+\s*/g, " - ")
        .replace(/\s+/g, " "),
    )
      .slice(0, 120)
      .join("")
      .replace(/^[\s.~-]+|[\s.~-]+$/g, "");
  let host = "";
  try {
    host = new URL(capture.pageUrl).hostname;
  } catch {
    /* keep empty */
  }
  const title = clean(capture.pageTitle) || clean(host) || "page";
  return `${title}.tancrawl.zip`;
}

export function zipFileName(capture: ElementCapture): string {
  let host = "page";
  try {
    host = new URL(capture.pageUrl).hostname;
  } catch {
    /* keep default */
  }
  return `${safeFileName(`${host}-${capture.element.tagName}-${capture.id}`)}.zip`;
}
