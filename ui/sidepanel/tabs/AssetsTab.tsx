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
  const [type, setType] = useState<PageAssetType | "all">("all");
  const [query, setQuery] = useState("");
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);

  const counts = useMemo(() => {
    const c = new Map<PageAssetType, number>();
    for (const a of info?.assets ?? []) c.set(a.type, (c.get(a.type) ?? 0) + 1);
    return c;
  }, [info]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (info?.assets ?? []).filter((a) => (type === "all" || a.type === type) && (!q || a.filename.toLowerCase().includes(q) || a.url.toLowerCase().includes(q)));
  }, [info, type, query]);

  const save = async (a: PageAsset) => {
    try {
      await downloadAsset(a, info?.meta.url ?? "");
      onNotice("ok", `Downloading ${a.filename}.`);
    } catch (e) {
      onNotice("err", `Could not download ${a.filename}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveAll = async () => {
    if (shown.length > 25 && !confirm(`Download ${shown.length} files into your Downloads folder?`)) return;
    let failed = 0;
    setBulk({ done: 0, total: shown.length });
    for (let i = 0; i < shown.length; i++) {
      try {
        await downloadAsset(shown[i]!, info?.meta.url ?? "");
      } catch {
        failed++;
      }
      setBulk({ done: i + 1, total: shown.length });
    }
    setBulk(null);
    onNotice(failed ? "err" : "ok", `Started ${shown.length - failed} download(s)${failed ? `, ${failed} failed` : ""}.`);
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
        <button className="icon-btn" onClick={onReload} disabled={loading} aria-label="Reload assets" title="Reload assets"><Icon.refresh /></button>
      </div>
      <div className="chips" role="group" aria-label="Asset type">
        <button aria-pressed={type === "all"} onClick={() => setType("all")}>All <span className="n">{info.assets.length}</span></button>
        {TYPE_LABELS.filter(([t]) => counts.get(t)).map(([t, label]) => (
          <button key={t} aria-pressed={type === t} onClick={() => setType(t)}>
            {label} <span className="n">{counts.get(t)}</span>
          </button>
        ))}
      </div>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="muted">{shown.length} shown · hover a file to download it</span>
        <button onClick={saveAll} disabled={!shown.length || !!bulk}>
          {bulk ? `Downloading ${bulk.done}/${bulk.total}…` : `Download all (${shown.length})`}
        </button>
      </div>
      <ul className="asset-grid">
        {shown.map((a) => (
          <li key={a.url} className="asset" tabIndex={0} aria-label={`${a.filename}, ${a.type}`}>
            <div className="asset-thumb">
              <Thumb asset={a} />
              <div className="asset-hover">
                <button className="primary" onClick={() => save(a)} aria-label={`Download ${a.filename}`} title="Download">
                  <Icon.download /> Download
                </button>
                <div className="asset-hover-row">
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
              </div>
            </div>
            <div className="asset-meta">
              <span className="asset-name" title={a.svg === undefined ? a.url : a.filename}>{a.filename}</span>
              <span className="asset-sub">
                {[a.type, a.width && a.height ? `${a.width}×${a.height}` : "", formatBytes(a.bytes)].filter(Boolean).join(" · ")}
              </span>
              <span className="asset-src" title={a.source}>{a.source}</span>
            </div>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="muted">No assets match.</p>}
    </div>
  );
}
