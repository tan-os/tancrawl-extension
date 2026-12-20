import { useMemo, useState } from "react";
import type { PageAsset, PageAssetType, PageInfo } from "../../../lib/shared/types";
import { Icon } from "../icons";
import type { CopyFn } from "./common";

const TYPE_LABELS: [PageAssetType, string][] = [
  ["image", "Images"],
  ["svg", "SVG"],
  ["icon", "Icons"],
  ["font", "Fonts"],
  ["video", "Video"],
  ["audio", "Audio"],
  ["other", "Other"],
];

const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export function formatBytes(n?: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Downloads-folder-safe relative path: <host>-assets/<file>. */
export function downloadPath(asset: PageAsset, pageUrl: string): string {
  let host = "page";
  try {
    host = new URL(pageUrl).hostname || host;
  } catch {
    /* keep default */
  }
  const clean = (s: string) =>
    s
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, "-")
      .replace(/^[.\s-]+|[.\s]+$/g, "")
      .slice(0, 120);
  return `${clean(host) || "page"}-assets/${clean(asset.filename) || `asset.${asset.type}`}`;
}

/** Save one asset with the browser's download manager (inline SVGs from their markup). */
export async function downloadAsset(asset: PageAsset, pageUrl: string): Promise<void> {
  const filename = downloadPath(asset, pageUrl);
  if (asset.svg !== undefined) {
    const url = URL.createObjectURL(new Blob([asset.svg], { type: "image/svg+xml" }));
    try {
      await chrome.downloads.download({ url, filename, conflictAction: "uniquify" });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return;
  }
  await chrome.downloads.download({ url: asset.url, filename, conflictAction: "uniquify" });
}

function Thumb({ asset }: { asset: PageAsset }) {
  const [failed, setFailed] = useState(false);
  const visual = asset.type === "image" || asset.type === "svg" || asset.type === "icon";
  if (visual && !failed) {
    // Untrusted markup/URLs are only ever rendered through <img> (no script execution).
    return <img src={asset.svg !== undefined ? svgDataUrl(asset.svg) : asset.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  }
  const icon =
    asset.type === "font" ? <span className="glyph">Aa</span> : asset.type === "video" ? <Icon.film /> : asset.type === "audio" ? <Icon.music /> : visual ? <Icon.image /> : <Icon.file />;
  return <span className="ph">{icon}</span>;
}

function AssetCard({ asset: a, onSave, onCopy }: { asset: PageAsset; onSave: (a: PageAsset) => void; onCopy: CopyFn }) {
  const detail = [a.type, a.width && a.height ? `${a.width}×${a.height}` : "", formatBytes(a.bytes), a.source].filter(Boolean).join(" · ");
  return (
    <li className="asset" tabIndex={0} aria-label={`${a.filename}, ${a.type}`} title={`${a.svg === undefined ? a.url : a.filename}\n${detail}`}>
      <Thumb asset={a} />
      <span className="asset-name">{a.filename}</span>
      <div className="asset-actions">
        <button className="icon-btn" onClick={() => onSave(a)} aria-label={`Download ${a.filename}`} title="Download"><Icon.download /></button>
        {a.svg === undefined && (
          <button className="icon-btn" onClick={() => void chrome.tabs.create({ url: a.url })} aria-label={`Open ${a.filename}`} title="Open in new tab"><Icon.external /></button>
        )}
        <button
          className="icon-btn"
          onClick={() => onCopy(a.svg ?? a.url, a.svg !== undefined ? "SVG markup" : "asset URL")}
          aria-label={a.svg !== undefined ? `Copy SVG ${a.filename}` : `Copy URL of ${a.filename}`}
          title={a.svg !== undefined ? "Copy SVG markup" : "Copy URL"}
        >
          {a.svg !== undefined ? <Icon.code /> : <Icon.link />}
        </button>
      </div>
    </li>
  );
}

export function AssetsTab({
  info,
  loading,
  error,
  onReload,
  onCopy,
  onNotice,
}: {
  info: PageInfo | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onCopy: CopyFn;
  onNotice: (kind: "ok" | "err", text: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [bulk, setBulk] = useState<{ label: string; done: number; total: number } | null>(null);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = (info?.assets ?? []).filter((a) => !q || a.filename.toLowerCase().includes(q) || a.url.toLowerCase().includes(q));
    return TYPE_LABELS.map(([type, label]) => ({ type, label, assets: shown.filter((a) => a.type === type) })).filter((s) => s.assets.length);
  }, [info, query]);
  const total = sections.reduce((n, s) => n + s.assets.length, 0);

  const save = async (a: PageAsset) => {
    try {
      await downloadAsset(a, info?.meta.url ?? "");
      onNotice("ok", `Downloading ${a.filename}.`);
    } catch (e) {
      onNotice("err", `Could not download ${a.filename}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveAll = async (label: string, list: PageAsset[]) => {
    if (list.length > 25 && !confirm(`Download ${list.length} files into your Downloads folder?`)) return;
    let failed = 0;
    setBulk({ label, done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      try {
        await downloadAsset(list[i]!, info?.meta.url ?? "");
      } catch {
        failed++;
      }
      setBulk({ label, done: i + 1, total: list.length });
    }
    setBulk(null);
    onNotice(failed ? "err" : "ok", `Started ${list.length - failed} download(s)${failed ? `, ${failed} failed` : ""}.`);
  };

  if (!info) {
    return (
      <div className="empty">
        {error ? <div className="notice err">{error}</div> : <h2>{loading ? "Loading the page's assets…" : "Assets"}</h2>}
        <p>Every image, SVG, icon, font, video and audio file the page uses or loaded.</p>
        {!loading && <button className="primary" onClick={onReload}>Load assets</button>}
      </div>
    );
  }

  return (
    <div className="assets">
      <div className="assets-head">
        <input type="search" placeholder="Filter by name or URL" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter assets" />
        <button onClick={() => saveAll("all", sections.flatMap((s) => s.assets))} disabled={!total || !!bulk} title="Download every asset shown">
          {bulk?.label === "all" ? `${bulk.done}/${bulk.total}…` : `Download all (${total})`}
        </button>
        <button className="icon-btn" onClick={onReload} disabled={loading} aria-label="Reload assets" title="Reload assets"><Icon.refresh /></button>
      </div>
      {sections.map((s) => (
        <section key={s.type} className="asset-section" aria-label={s.label}>
          <div className="asset-section-head">
            <h3>{s.label} <span className="n">{s.assets.length}</span></h3>
            <button className="link-btn" onClick={() => saveAll(s.type, s.assets)} disabled={!!bulk} aria-label={`Download all ${s.label}`}>
              {bulk?.label === s.type ? `${bulk.done}/${bulk.total}…` : "Download all"}
            </button>
          </div>
          <ul className="asset-grid">
            {s.assets.map((a) => (
              <AssetCard key={a.url} asset={a} onSave={save} onCopy={onCopy} />
            ))}
          </ul>
        </section>
      ))}
      {!total && <p className="muted">No assets match.</p>}
    </div>
  );
}
