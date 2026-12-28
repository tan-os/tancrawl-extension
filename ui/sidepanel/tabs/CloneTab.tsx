import type { ExportProgress } from "../../../lib/shared/export-runner";

function DocDownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M12 11v6M9.5 14.5 12 17l2.5-2.5" />
    </svg>
  );
}

export interface CloneResult {
  filename: string;
  nodes: number;
  assets: number;
  failed: number;
}

export function CloneTab({
  pageHost,
  busy,
  progress,
  warm,
  setWarm,
  onClone,
  onCancel,
  result,
  floating,
}: {
  pageHost: string;
  busy: boolean;
  progress: ExportProgress | null;
  warm: boolean;
  setWarm: (v: boolean) => void;
  onClone: () => void;
  onCancel: () => void;
  result: CloneResult | null;
  floating: boolean;
}) {
  return (
    <div className="clone">
      <div className="clone-card">
        <div className="clone-icon"><DocDownloadIcon /></div>
        <h2>Clone Website Code</h2>
        <p className="clone-desc">Download the full page as a ZIP with its HTML, CSS, images and animations.</p>
        <p className="clone-meta">{pageHost || "current tab"}</p>
        <button className="primary clone-btn" onClick={onClone} disabled={busy} aria-label="Download Code">
          <span className="clone-btn-icon"><DocDownloadIcon /></span>
          {busy ? "Cloning…" : "Download Code"}
        </button>
        {busy && (
          <div className="clone-progress">
            <span>{progress?.message ?? "Working…"}</span>
            <progress value={progress?.done ?? 0} max={progress?.total || 1} />
            <button onClick={onCancel}>Cancel</button>
          </div>
        )}
        {result && !busy && (
          <p className="clone-result" role="status">
            Saved {result.filename} · {result.nodes} elements · {result.assets} assets{result.failed ? ` · ${result.failed} kept as URLs` : ""}
          </p>
        )}
        {!floating && !busy && (
          <p className="clone-hint">Cloning switches to the floating panel so the page is captured at its full width, not squeezed by the side panel.</p>
        )}
        <label className="check clone-opt">
          <input type="checkbox" checked={warm} onChange={(e) => setWarm(e.target.checked)} /> Scroll through the page first to load lazy content and record its animations
        </label>
        <hr />
        <dl className="clone-features">
          <dt>Full Page HTML</dt><dd><span className="badge">Sanitized</span></dd>
          <dt>Embedded Assets</dt><dd><span className="badge">CSS/IMG</span></dd>
          <dt>Full Animations</dt><dd><span className="badge">CSS/WAAPI/Scroll</span></dd>
        </dl>
        <p className="clone-note">A reconstruction of the rendered page, not the site's source code. Only clone pages you are authorized to copy.</p>
      </div>
    </div>
  );
}
