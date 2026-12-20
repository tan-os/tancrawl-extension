import { Fragment, useMemo, useState } from "react";
import type { ColorUse, ElementCapture, PageInfo, PageTypeStyle } from "../../../lib/shared/types";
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

function Colors({ info, onCopy }: { info: PageInfo; onCopy: CopyFn }) {
  const [use, setUse] = useState<ColorUse | "all">("all");
  const uses = useMemo(() => (Object.keys(USE_LABELS) as ColorUse[]).filter((u) => info.colors.some((c) => c.uses.includes(u))), [info]);
  const shown = info.colors.filter((c) => use === "all" || c.uses.includes(use));
  const total = info.colors.reduce((n, c) => n + c.count, 0) || 1;
  return (
    <>
      <div className="palette" aria-hidden="true">
        {info.colors.slice(0, 14).map((c) => (
          <span key={c.hex} style={{ background: c.hex, flex: Math.max(1, Math.round((c.count / total) * 100)) }} title={c.hex} />
        ))}
      </div>
      <div className="chips" role="group" aria-label="Color usage">
        <button aria-pressed={use === "all"} onClick={() => setUse("all")}>All <span className="n">{info.colors.length}</span></button>
        {uses.map((u) => (
          <button key={u} aria-pressed={use === u} onClick={() => setUse(u)}>{USE_LABELS[u]}</button>
        ))}
      </div>
      <ul className="color-list">
        {shown.map((c) => (
          <li key={c.hex}>
            <button onClick={() => onCopy(c.hex, c.hex)} aria-label={`Copy ${c.hex}`} title="Copy hex">
              <Swatch color={c.hex} />
              <span className="hex">{c.hex}</span>
              <span className="uses">{c.uses.map((u) => USE_LABELS[u]).join(", ")}</span>
              <span className="n">{c.count}×</span>
            </button>
          </li>
        ))}
      </ul>
      <div>
        <button onClick={() => onCopy(info.colors.map((c, i) => `  --color-${i + 1}: ${c.hex};`).join("\n").replace(/^/, ":root {\n") + "\n}", "colors as CSS variables")}>
          Copy as CSS variables
        </button>
      </div>
    </>
  );
}

function Typography({ info, onCopy }: { info: PageInfo; onCopy: CopyFn }) {
  const { families, styles } = info.typography;
  return (
    <>
      <h3>Font families</h3>
      <ul className="family-list">
        {families.map((f) => (
          <li key={f.family}>
            <span className="fam" style={{ fontFamily: `"${f.family}", system-ui` }}>{f.family}</span>
            {f.webFont && <span className="badge src">web font</span>}
            <span className="muted">weights {f.weights.join(", ")}</span>
            <span className="n">{f.count}×</span>
          </li>
        ))}
      </ul>
      {!families.length && <p className="muted">No visible text found.</p>}
      <h3>Type styles ({styles.length})</h3>
      <ul className="type-list">
        {styles.map((t, i) => (
          <li key={i}>
            <button onClick={() => onCopy(typeCss(t), `${t.size} ${t.weight} type style`)} aria-label={`Copy type style ${t.size} ${t.weight}`} title="Copy CSS">
              <span
                className="sample"
                style={{ fontFamily: `"${t.family}", system-ui`, fontSize: `min(${t.size}, 34px)`, fontWeight: Number(t.weight) || undefined, letterSpacing: t.letterSpacing !== "normal" ? t.letterSpacing : undefined }}
              >
                {t.sample}
              </span>
              <span className="spec">
                {t.family} · {t.size} / {t.weight} · lh {t.lineHeight}
                {t.letterSpacing !== "normal" ? ` · ls ${t.letterSpacing}` : ""} · {t.tags.join(", ")} · {t.count}×
              </span>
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
    ["Canonical", m.canonical],
    ["Language", m.lang],
    ["Charset", m.charset],
    ["Viewport", m.viewport],
    ["Robots", m.robots],
    ["Author", m.author],
    ["Keywords", m.keywords],
    ["Generator", m.generator],
  ];
  const ogImage = m.social["og:image"] ?? m.social["twitter:image"];
  return (
    <>
      <dl className="kv">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>
        ))}
        {m.themeColor && (<><dt>Theme color</dt><dd><Swatch color={m.themeColor} />{m.themeColor}</dd></>)}
        {m.favicon && (<><dt>Favicon</dt><dd><img className="favicon" src={m.favicon} alt="" referrerPolicy="no-referrer" />{m.favicon}</dd></>)}
      </dl>
      {Object.keys(m.social).length > 0 && (
        <>
          <h3>Social (Open Graph / Twitter)</h3>
          {ogImage && /^https?:/i.test(ogImage) && <img className="og" src={ogImage} alt="Social preview image" referrerPolicy="no-referrer" />}
          <dl className="kv">
            {Object.entries(m.social).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
          </dl>
        </>
      )}
      <h3>Page</h3>
      <dl className="kv">
        <dt>Elements</dt><dd>{m.counts.elements}</dd>
        <dt>Images</dt><dd>{m.counts.images}</dd>
        <dt>Links</dt><dd>{m.counts.links}</dd>
        <dt>Stylesheets</dt><dd>{m.counts.stylesheets}</dd>
        <dt>Scripts</dt><dd>{m.counts.scripts}</dd>
        <dt>Iframes</dt><dd>{m.counts.iframes}</dd>
      </dl>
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
}: {
  info: PageInfo | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  capture: ElementCapture | null;
  onCopy: CopyFn;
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
            <Colors info={info} onCopy={onCopy} />
          </Section>
          <Section title={`Typography (${info.typography.styles.length})`} icon={<Icon.type />} onCopy={onCopy} defaultOpen>
            <Typography info={info} onCopy={onCopy} />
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
