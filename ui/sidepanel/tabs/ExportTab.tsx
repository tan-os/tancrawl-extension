import { useMemo } from "react";
import { buildExportFiles } from "../../../lib/shared/export-format";
import type { ExportOptions } from "../../../lib/shared/types";
import { List, type OptionTabProps } from "./common";

export function ExportTab({ capture, options, setOptions, onDownload, busy }: OptionTabProps & { onDownload: () => void; busy: boolean }) {
  const set = <K extends keyof ExportOptions>(k: K, v: ExportOptions[K]) => setOptions((o) => ({ ...o, [k]: v }));
  // Preview of the package structure (asset files depend on what downloads succeed).
  const files = useMemo(() => Object.keys(buildExportFiles(capture, options, []).files).sort(), [capture, options]);
  const selectedAssets = options.downloadAssets ? options.selectedAssetIds.length : 0;
  return (
    <div>
      <h2>Contents</h2>
      <label className="check"><input type="checkbox" checked={options.includeSourceCss} onChange={(e) => set("includeSourceCss", e.target.checked)} /> Source CSS (accessible matching rules)</label>
      <label className="check"><input type="checkbox" checked={options.includeComputedCss} onChange={(e) => set("includeComputedCss", e.target.checked)} /> Computed CSS (generated reconstruction)</label>
      <label className="check"><input type="checkbox" checked={options.includeAnimations} onChange={(e) => set("includeAnimations", e.target.checked)} /> Animation files (keyframes)</label>
      <label className="check"><input type="checkbox" checked={options.includeComponentJs} onChange={(e) => set("includeComponentJs", e.target.checked)} /> Generated behavior scaffold (<code>component.js</code>, only if behavior was inferred or notes were added)</label>
      <label className="check"><input type="checkbox" checked={options.downloadAssets} onChange={(e) => set("downloadAssets", e.target.checked)} /> Download the element's assets ({options.selectedAssetIds.length} files)</label>
      <h2>Behavior notes</h2>
      <List items={capture.behavior.map((b) => `[${b.kind}] ${b.target ? `${b.target}: ` : ""}${b.description}`)} empty="No interactive behavior detected in the markup." />
      <p className="muted">Describe behavior you observed (e.g. “button opens a menu”). Notes become TODO comments in the generated <code>component.js</code>. The page's original JavaScript is never exported.</p>
      <textarea rows={3} value={options.interactionNotes} onChange={(e) => set("interactionNotes", e.target.value)} aria-label="Behavior notes" />
      <h2>Package structure</h2>
      <pre>{["element-capture/", ...files.map((f) => `  ${f}`), selectedAssets ? `  assets/ (up to ${selectedAssets} files)` : ""].filter(Boolean).join("\n")}</pre>
      <p className="muted">Output is framework-neutral HTML + CSS. Empty files are omitted.</p>
      <button className="primary" onClick={onDownload} disabled={busy}>Download ZIP</button>
    </div>
  );
}
