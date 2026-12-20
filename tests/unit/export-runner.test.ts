import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { ExportCancelled, prepareExport, zipExport } from "../../lib/shared/export-runner";
import { DEFAULT_EXPORT_OPTIONS, DEFAULT_SETTINGS, type AssetFetchResult } from "../../lib/shared/types";
import { fakeCapture } from "./helpers";

const fetcher = async (url: string): Promise<AssetFetchResult> =>
  url.includes("cdn.other.test")
    ? { ok: false, url, reason: "Blocked (CORS)" }
    : { ok: true, url, mimeType: "image/png", size: 4, base64: btoa("PNG!") };

describe("export runner", () => {
  it("downloads selected assets, keeps blocked ones as URLs, and zips a predictable structure", async () => {
    const c = fakeCapture();
    const progress: string[] = [];
    const build = await prepareExport(c, { ...DEFAULT_EXPORT_OPTIONS, selectedAssetIds: ["a1", "a2", "a3"] }, fetcher, DEFAULT_SETTINGS.limits, (p) => progress.push(p.phase));
    expect(build.assets.filter((a) => a.downloaded).map((a) => a.localPath).sort()).toEqual(["assets/a.png", "assets/bg.png"]);
    expect(build.assets.find((a) => a.id === "a3")!.warning).toMatch(/Blocked/);
    const blob = await zipExport(build, (p) => progress.push(p.phase));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const names = Object.keys(zip.files).filter((n) => !n.endsWith("/")).sort();
    expect(names).toEqual([
      "element-capture/README.md",
      "element-capture/assets/a.png",
      "element-capture/assets/bg.png",
      "element-capture/capture-metadata.json",
      "element-capture/index.html",
      "element-capture/styles.css",
    ]);
    expect(await zip.file("element-capture/assets/a.png")!.async("string")).toBe("PNG!");
    expect(progress).toContain("assets");
    expect(progress.at(-1)).toBe("done");
  });

  it("respects the total download limit and cancellation", async () => {
    const c = fakeCapture();
    const limits = { ...DEFAULT_SETTINGS.limits, maxTotalDownloadBytes: 5 };
    const build = await prepareExport(c, { ...DEFAULT_EXPORT_OPTIONS, selectedAssetIds: ["a1", "a2"] }, fetcher, limits);
    expect(build.assets.filter((a) => a.downloaded)).toHaveLength(1);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(prepareExport(c, { ...DEFAULT_EXPORT_OPTIONS, selectedAssetIds: ["a1"] }, fetcher, DEFAULT_SETTINGS.limits, () => {}, ctrl.signal)).rejects.toBeInstanceOf(ExportCancelled);
  });
});
