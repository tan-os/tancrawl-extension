import { Fragment } from "react";
import type { ColorUse, ElementCapture, PageFontFamily, PageInfo, PageTypeStyle } from "../../../lib/shared/types";
import { PALETTE_FORMATS, paletteFile, type PaletteFormat } from "../../../lib/shared/palette";
import { Icon } from "../icons";
import { Code, List, Section, Swatch, type CopyFn } from "./common";

const USE_LABELS: Record<ColorUse, string> = {
  text: "Text",
  background: "Background",
  border: "Border",
  fill: "SVG fill",
  stroke: "SVG stroke",
  gradient: "Gradient",
  shadow: "Shadow",
};

const typeCss = (t: PageTypeStyle) =>
  [`font-family: ${/\s/.test(t.family) ? `"${t.family}"` : t.family};`, `font-size: ${t.size};`, `font-weight: ${t.weight};`, `line-height: ${t.lineHeight};`, t.letterSpacing !== "normal" ? `letter-spacing: ${t.letterSpacing};` : ""]
    .filter(Boolean)
    .join("\n");

const safeName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, "-")
    .replace(/^[.\s-]+|[.\s]+$/g, "")
    .slice(0, 100) || "file";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || "page";
  } catch {
    return "page";
  }
}

async function downloadText(filename: string, text: string, mime: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  try {
    await chrome.downloads.download({ url, filename, conflictAction: "uniquify" });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

type Notify = (kind: "ok" | "err", text: string) => void;

function Colors({ info, onCopy, onNotice }: { info: PageInfo; onCopy: CopyFn; onNotice: Notify }) {
  const host = hostOf(info.meta.url);
  const exportAs = async (format: PaletteFormat) => {
    const f = PALETTE_FORMATS.find((x) => x.format === format)!;
    const filename = `${safeName(host)}-palette.${f.ext}`;
    try {
      await downloadText(filename, paletteFile(info.colors, format, info.meta.url), f.mime);
      onNotice("ok", `Exported ${info.colors.length} colors as ${f.label} (${filename}).`);
    } catch (e) {
      onNotice("err", `Could not export the palette: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <>
      <ul className="color-grid">
        {info.colors.map((c) => (
          <li key={c.hex} className="color" title={`${c.hex} · ${c.uses.map((u) => USE_LABELS[u]).join(", ")} · ${c.count}×`}>
            <span className="chip-swatch" style={{ background: c.hex }} />
            <span className="hex">{c.hex}</span>
            <button className="color-copy" onClick={() => onCopy(c.hex, c.hex)} aria-label={`Copy ${c.hex}`} title={`Copy ${c.hex}`}>
              <Icon.copy />
            </button>
          </li>
        ))}
      </ul>
      <details className="menu">
        <summary className="menu-btn"><Icon.download /> Export palette</summary>
        <div className="menu-list" role="menu">
          {PALETTE_FORMATS.map((f) => (
            <button key={f.format} role="menuitem" onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; void exportAs(f.format); }}>
              {f.label} <span className="muted">.{f.ext}</span>
            </button>
          ))}
        </div>
      </details>
    </>
  );
}

function Typography({ info, onCopy, onNotice }: { info: PageInfo; onCopy: CopyFn; onNotice: Notify }) {
  const { families, styles } = info.typography;
  const host = hostOf(info.meta.url);
  const downloadFamily = async (f: PageFontFamily) => {
    let failed = 0;
    for (const file of f.files) {
      const name = decodeURIComponent(new URL(file.url).pathname.split("/").pop() || "font");
      try {
        await chrome.downloads.download({ url: file.url, filename: `${safeName(host)}-fonts/${safeName(f.family)}/${safeName(name)}`, conflictAction: "uniquify" });
      } catch {
        failed++;
      }
    }
    onNotice(failed ? "err" : "ok", `Downloading ${f.files.length - failed} file(s) of ${f.family}${failed ? `, ${failed} failed` : ""}. Check the font's license before reusing it.`);
  };
  return (
    <>
      <ul className="family-list">
        {families.map((f) => (
          <li key={f.family}>
            <span className="fam" style={{ fontFamily: `"${f.family}", system-ui` }} title={f.family}>{f.family}</span>
            <span className="fam-meta">{f.weights.join(" · ")}</span>
            <span className="n">{f.count}×</span>
            {f.files.length ? (
              <button className="icon-btn" onClick={() => downloadFamily(f)} aria-label={`Download font ${f.family}`} title={`Download ${f.files.length} font file(s)`}>
                <Icon.download />
              </button>
            ) : (
              <span className="badge" title="No font file: provided by the visitor's system">system</span>
            )}
          </li>
        ))}
      </ul>
      {!families.length && <p className="muted">No visible text found.</p>}
      <h3>Type scale <span className="n">{styles.length}</span></h3>
      <ul className="type-list">
        {styles.map((t, i) => (
          <li key={i}>
            <button onClick={() => onCopy(typeCss(t), `${t.size} ${t.weight} type style`)} aria-label={`Copy type style ${t.size} ${t.weight}`} title={`${t.family} · line-height ${t.lineHeight}${t.letterSpacing !== "normal" ? ` · letter-spacing ${t.letterSpacing}` : ""} · ${t.tags.join(", ")} · ${t.count}×\nClick to copy CSS`}>
              <span className="sample" style={{ fontFamily: `"${t.family}", system-ui`, fontSize: `min(${t.size}, 20px)`, fontWeight: Number(t.weight) || undefined }}>
                {t.sample}
              </span>
              <span className="spec">{parseFloat(t.size)}/{t.weight}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Metadata({ info }: { info: PageInfo }) {
  const m = info.meta;
  const rows: [string, string | undefined][] = [
    ["Title", m.title],
    ["Description", m.description],
    ["URL", m.url],
    ["Canonical", m.canonical && m.canonical !== m.url ? m.canonical : undefined],
    ["Language", [m.lang, m.charset].filter(Boolean).join(" · ")],
    ["Viewport", m.viewport],
    ["Robots", m.robots],
    ["Author", m.author],
    ["Generator", m.generator],
  ];
  const ogImage = m.social["og:image"] ?? m.social["twitter:image"];
  const socialCount = Object.keys(m.social).length;
  return (
    <>
      <div className="meta-head">
        {m.favicon && <img className="favicon" src={m.favicon} alt="" referrerPolicy="no-referrer" />}
        {m.themeColor && <Swatch color={m.themeColor} />}
        <span className="meta-counts">
          {m.counts.elements} elements · {m.counts.images} images · {m.counts.links} links · {m.counts.stylesheets} CSS · {m.counts.scripts} scripts
        </span>
      </div>
      <dl className="kv compact">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <Fragment key={k}><dt>{k}</dt><dd title={v}>{v}</dd></Fragment>
        ))}
        {m.themeColor && (<><dt>Theme</dt><dd>{m.themeColor}</dd></>)}
      </dl>
      {socialCount > 0 && (
        <details className="social">
          <summary>Open Graph &amp; Twitter <span className="n">{socialCount}</span></summary>
          <div className="social-body">
            {ogImage && /^https?:/i.test(ogImage) && <img className="og" src={ogImage} alt="Social preview image" referrerPolicy="no-referrer" />}
            <dl className="kv compact">
              {Object.entries(m.social).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd title={v}>{v}</dd></Fragment>))}
            </dl>
          </div>
        </details>
      )}
    </>
  );
}

function ElementCss({ capture }: { capture: ElementCapture }) {
  const s = capture.styles;
  return (
    <>
      {s.warnings.length > 0 && <div className="notice warn"><List items={s.warnings} /></div>}
      <h3>Computed CSS <span className="badge gen">generated reconstruction</span></h3>
      <p className="muted">Reconstructed from the browser's resolved styles and scoped under <code>.{capture.rootClass}</code>. Not the original stylesheet.</p>
      <Code text={s.computedCss} />
      {s.interactionCss && (<><h3>Interaction states <span className="badge gen">mapped</span></h3><Code text={s.interactionCss} /></>)}
      <h3>Source CSS <span className="badge src">captured</span></h3>
      <p className="muted">{s.sourceRules.length} accessible rule(s) matched the element or its descendants.</p>
      <Code text={s.sourceCss.join("\n\n")} />
      <h3>Custom properties</h3>
      <Code text={Object.entries(s.customProperties).map(([k, v]) => `${k}: ${v};`).join("\n") || "(none discovered)"} />
      {s.fontFaces.length > 0 && <Code label="@font-face" text={s.fontFaces.join("\n\n")} />}
      <h3>Inaccessible stylesheets</h3>
      <List items={s.inaccessibleStylesheets} empty="All stylesheets were readable." />
    </>
  );
}

export function StylesTab({
  info,
  loading,
  error,
  onReload,
  capture,
  onCopy,
  onNotice,
}: {
  info: PageInfo | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  capture: ElementCapture | null;
  onCopy: CopyFn;
  onNotice: Notify;
}) {
  return (
    <>
      {!info ? (
        <div className="empty">
          {error ? <div className="notice err">{error}</div> : <h2>{loading ? "Reading the page's styles…" : "Page styles"}</h2>}
          <p>Colors, typography and metadata of the whole page.</p>
          {!loading && <button className="primary" onClick={onReload}>Load styles</button>}
        </div>
      ) : (
        <>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">Whole page · read in {info.ms} ms</span>
            <button className="icon-btn" onClick={onReload} disabled={loading} aria-label="Reload styles" title="Reload styles"><Icon.refresh /></button>
          </div>
          <Section title={`Colors (${info.colors.length})`} icon={<Icon.palette />} onCopy={onCopy} defaultOpen>
            <Colors info={info} onCopy={onCopy} onNotice={onNotice} />
          </Section>
          <Section title={`Typography (${info.typography.families.length} fonts)`} icon={<Icon.type />} onCopy={onCopy} defaultOpen>
            <Typography info={info} onCopy={onCopy} onNotice={onNotice} />
          </Section>
          <Section title="Page metadata" icon={<Icon.globe />} onCopy={onCopy} defaultOpen>
            <Metadata info={info} />
          </Section>
        </>
      )}
      {capture && (
        <Section title="Selected element CSS" icon={<Icon.code />} onCopy={onCopy} copy={capture.styles.computedCss}>
          <ElementCss capture={capture} />
        </Section>
      )}
    </>
  );
}
