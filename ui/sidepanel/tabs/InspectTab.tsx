import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ElementCapture } from "../../../lib/shared/types";
import { buildClipboardText, generatedCss } from "../../../lib/shared/export-format";
import { aiPrompt } from "../../../lib/shared/ai-prompt";
import { boxShorthand, designMd, htmlToJsx, tailwindMarkup, toScss } from "../../../lib/shared/code-formats";
import { Icon } from "../icons";
import { Section, Swatch, type CopyFn } from "./common";

export type { CopyFn };

/** Scaled, sandboxed live preview (no scripts, opaque origin). */
function Preview({ capture }: { capture: ElementCapture }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(360);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const w = Math.max(1, capture.element.rect.width);
  const h = Math.max(1, capture.element.rect.height);
  const scale = Math.min(1, (stageWidth - 24) / w, 220 / h);
  const srcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden}</style><style>${generatedCss(capture).replace(/<\/style/gi, "<\\/style")}</style></head><body>${capture.element.html}</body></html>`;
  return (
    <div className="card preview-card">
      <div className="stage" ref={stageRef} style={{ height: Math.max(130, h * scale + 24) }}>
        <div style={{ width: w * scale, height: h * scale }}>
          <iframe sandbox="" srcDoc={srcDoc} title="Element preview" width={w} height={h} style={{ transform: `scale(${scale})` }} />
        </div>
      </div>
      <div className="meta">
        <span>{capture.element.summary.label}</span>
        <span>{w}px × {h}px</span>
      </div>
    </div>
  );
}

function BoxModel({ capture }: { capture: ElementCapture }) {
  const s = capture.element.summary;
  const v = (x: string) => (x === "0px" ? "0" : x.replace(/px$/, ""));
  const ring = (cls: string, label: string, vals: [string, string, string, string], inner: ReactNode) => (
    <div className={`layer ${cls}`}>
      <span className="lbl">{label}</span>
      <span className="top">{v(vals[0])}</span>
      <span className="left">{v(vals[3])}</span>
      <div className="inner">{inner}</div>
      <span className="right">{v(vals[1])}</span>
      <span className="bottom">{v(vals[2])}</span>
    </div>
  );
  const pad = s.padding;
  const borderBox = s.boxSizing === "border-box";
  const px = (x: string) => parseFloat(x) || 0;
  const cw = Math.round(s.width - px(pad[1]) - px(pad[3]) - px(s.border[1]) - px(s.border[3]));
  const ch = Math.round(s.height - px(pad[0]) - px(pad[2]) - px(s.border[0]) - px(s.border[2]));
  return (
    <div className="boxmodel" aria-label="Box model">
      {ring("margin", "margin", s.margin, ring("border", "border", s.border, ring("padding", "padding", pad, <div className="content">{Math.max(0, cw)} × {Math.max(0, ch)}</div>)))}
      <div className="muted" style={{ textAlign: "center", marginTop: 4 }}>box-sizing: {s.boxSizing}{borderBox ? "" : " (width excludes padding/border)"}</div>
    </div>
  );
}

const CODE_TABS = ["CSS", "Tailwind", "SCSS", "JSX", "HTML", "HTML + CSS", "DESIGN.md"] as const;
type CodeTab = (typeof CODE_TABS)[number];

function CodeSection({ capture, onCopy, notes }: { capture: ElementCapture; onCopy: CopyFn; notes: string }) {
  const [tab, setTab] = useState<CodeTab>("CSS");
  const text = useMemo(() => {
    switch (tab) {
      case "CSS": return generatedCss(capture);
      case "Tailwind": return tailwindMarkup(capture);
      case "SCSS": return toScss(capture);
      case "JSX": return htmlToJsx(capture.element.html);
      case "HTML": return buildClipboardText(capture, "html");
      case "HTML + CSS": return buildClipboardText(capture, "html-css", notes);
      case "DESIGN.md": return designMd(capture);
    }
  }, [tab, capture, notes]);
  const shown = text.length > 150_000 ? `${text.slice(0, 150_000)}\n… (${Math.round(text.length / 1024)} KB total — use Copy for everything)` : text;
  return (
    <>
      <div className="code-tabs" role="group" aria-label="Code format">
        {CODE_TABS.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <pre>{shown}</pre>
      <div className="row">
        <button className="primary" onClick={() => onCopy(text, tab)} aria-label={`Copy ${tab}`}>
          Copy {tab}
        </button>
        <span className="muted" style={{ fontSize: 11 }}>
          {tab === "HTML" ? "Captured markup (sanitized)." : tab === "DESIGN.md" ? "Summary derived from computed styles." : "Generated reconstruction — not the site's original source."}
        </span>
      </div>
    </>
  );
}

/** Builds a rebuild-this-component prompt for an AI assistant from the capture. */
function AiPromptSection({ capture, onCopy }: { capture: ElementCapture; onCopy: CopyFn }) {
  // Keyed by capture id so a new selection hides the previous element's prompt.
  const [prompt, setPrompt] = useState<{ id: string; text: string } | null>(null);
  const text = prompt?.id === capture.id ? prompt.text : null;
  const generate = () => {
    const t = aiPrompt(capture);
    setPrompt({ id: capture.id, text: t });
    onCopy(t, "AI prompt");
  };
  return (
    <Section title="AI prompt" icon={<Icon.sparkle />} onCopy={onCopy} defaultOpen>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        A prompt that asks an AI coding assistant to rebuild this element from its captured spec: layout, typography, colours, states, accessibility and code.
      </p>
      <div className="row">
        <button className="primary with-icon" onClick={generate}>
          <Icon.sparkle /> {text ? "Regenerate AI prompt" : "Generate AI prompt"}
        </button>
        {text && (
          <button className="with-icon" onClick={() => onCopy(text, "AI prompt")} aria-label="Copy AI prompt">
            <Icon.copy /> Copy
          </button>
        )}
      </div>
      {text && <pre aria-label="AI prompt">{text.length > 150_000 ? `${text.slice(0, 150_000)}\n… (use Copy for everything)` : text}</pre>}
    </Section>
  );
}

export function InspectTab({ capture, onCopy, notes, onOpenTab }: { capture: ElementCapture; onCopy: CopyFn; notes: string; onOpenTab: (t: "styles") => void }) {
  const s = capture.element.summary;
  const typoCss = `font-family: ${s.fontFamily};\nfont-size: ${s.fontSize};\nfont-weight: ${s.fontWeight};\nline-height: ${s.lineHeight};\nletter-spacing: ${s.letterSpacing};\ncolor: ${s.color};`;
  const layoutCss = `width: ${s.width}px;\nheight: ${s.height}px;\nmargin: ${boxShorthand(s.margin)};\npadding: ${boxShorthand(s.padding)};\nbox-sizing: ${s.boxSizing};`;
  const fillCss = `color: ${s.color};\nbackground-color: ${s.backgroundColor};${s.backgroundImage !== "none" ? `\nbackground-image: ${s.backgroundImage};` : ""}\nopacity: ${s.opacity};\nborder-radius: ${s.borderRadius};${s.boxShadow !== "none" ? `\nbox-shadow: ${s.boxShadow};` : ""}`;
  const isFlex = s.display.includes("flex");
  const isGrid = s.display.includes("grid");
  const props: [string, string][] = [
    ["display", s.display],
    ["position", s.position],
    ["z-index", s.zIndex],
    ["overflow", s.overflow],
    ["opacity", s.opacity],
    ["cursor", s.cursor],
    ["box-sizing", s.boxSizing],
    ...(isFlex || isGrid ? ([["gap", s.gap], ["justify-content", s.justifyContent], ["align-items", s.alignItems]] as [string, string][]) : []),
    ...(isFlex ? ([["flex-direction", s.flexDirection]] as [string, string][]) : []),
    ...(isGrid ? ([["grid-template-columns", s.gridTemplateColumns]] as [string, string][]) : []),
  ];
  const states = capture.styles.sourceRules.filter((r) => r.statePseudo.length);
  const subtreeAnims = capture.animations.filter((a) => a.source !== "css-transition").length;
  const subtreeTransitions = capture.animations.length - subtreeAnims;

  return (
    <>
      <Preview capture={capture} />

      <AiPromptSection capture={capture} onCopy={onCopy} />

      <Section title="Layout" icon={<Icon.layout />} copy={layoutCss} onCopy={onCopy} defaultOpen>
        <div className="inline-dims">
          <span>Width</span><b>{s.width}px</b>
          <span>Height</span><b>{s.height}px</b>
        </div>
        <BoxModel capture={capture} />
      </Section>

      <Section title="Typography" icon={<Icon.type />} copy={typoCss} onCopy={onCopy} defaultOpen>
        <div className="font-name">
          <span>{s.fontName || "—"}</span>
        </div>
        <div className="row">
          <span className="badge">{s.fontWeight}{s.fontWeightName ? ` ${s.fontWeightName}` : ""}</span>
          <span className="badge">align-{s.textAlign}</span>
          {s.fontStyle !== "normal" && <span className="badge">{s.fontStyle}</span>}
          {s.textTransform !== "none" && <span className="badge">{s.textTransform}</span>}
        </div>
        <div className="metric-grid">
          <div className="metric"><div className="m-k">Size</div><div className="m-v">{s.fontSize}</div></div>
          <div className="metric"><div className="m-k">Line H</div><div className="m-v">{s.lineHeight}</div></div>
          <div className="metric"><div className="m-k">Letter</div><div className="m-v">{s.letterSpacing}</div></div>
        </div>
        <dl className="kv">
          <dt>Color</dt><dd><Swatch color={s.color} />{s.color}</dd>
        </dl>
        <div className="stack">{s.fontFamily}</div>
      </Section>

      <Section title="Fill" icon={<Icon.palette />} copy={fillCss} onCopy={onCopy}>
        <dl className="kv">
          <dt>Text color</dt><dd><Swatch color={s.color} />{s.color}</dd>
          <dt>Background</dt><dd><Swatch color={s.backgroundColor} />{s.backgroundColor}</dd>
          {s.backgroundImage !== "none" && (<><dt>Image</dt><dd>{s.backgroundImage.length > 160 ? `${s.backgroundImage.slice(0, 160)}…` : s.backgroundImage}</dd></>)}
          <dt>Opacity</dt><dd>{s.opacity}</dd>
          <dt>Border</dt><dd>{s.borderStyle === "none" ? "none" : <><Swatch color={s.borderColor} />{boxShorthand(s.border)} {s.borderStyle} {s.borderColor}</>}</dd>
          <dt>Radius</dt><dd>{s.borderRadius}</dd>
          <dt>Shadow</dt><dd>{s.boxShadow}</dd>
        </dl>
      </Section>

      <Section title="Motion" icon={<Icon.motion />} copy={`transition: ${s.transition};\nanimation: ${s.animation};`} onCopy={onCopy}>
        <dl className="kv">
          <dt>Transition</dt><dd>{s.transition}</dd>
          <dt>Animation</dt><dd>{s.animation}</dd>
          <dt>In subtree</dt><dd>{subtreeAnims} animation(s), {subtreeTransitions} transition(s)</dd>
        </dl>
      </Section>

      <Section title="Interactive States" icon={<Icon.pointer />} copy={capture.styles.interactionCss || undefined} onCopy={onCopy}>
        {states.length ? (
          <ul className="rules" style={{ margin: 0, paddingLeft: 16 }}>
            {states.slice(0, 30).map((r, i) => (
              <li key={i}>
                <code>{r.selector}</code> {r.statePseudo.map((p) => <span key={p} className="badge">:{p}</span>)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted" style={{ margin: 0 }}>No :hover / :focus / :active rules found in accessible stylesheets.</p>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 11 }}>States come from stylesheet rules; they are not triggered on the page.</p>
      </Section>

      <Section title="Properties" icon={<Icon.eye />} copy={props.map(([k, v]) => `${k}: ${v};`).join("\n")} onCopy={onCopy}>
        <dl className="kv">
          {props.map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
        </dl>
        <h3>Attributes</h3>
        <dl className="kv">
          {Object.entries(capture.element.attributes).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
        </dl>
        <dl className="kv">
          <dt>Selector</dt><dd>{capture.element.selector}{capture.element.selectorMatchCount !== 1 && ` (matches ${capture.element.selectorMatchCount})`}</dd>
          <dt>Page</dt><dd>{capture.pageUrl}</dd>
        </dl>
      </Section>

      <Section title="Code" icon={<Icon.terminal />} onCopy={onCopy} defaultOpen>
        <CodeSection capture={capture} onCopy={onCopy} notes={notes} />
      </Section>

      {(capture.limitations.length > 0 || capture.styles.warnings.length > 0) && (
        <Section title="Capture notes" icon={<Icon.info />} onCopy={onCopy}>
          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12 }}>
            {[...capture.styles.warnings, ...capture.limitations].map((l, i) => <li key={i}>{l}</li>)}
          </ul>
          <div><button onClick={() => onOpenTab("styles")}>Open Styles</button></div>
        </Section>
      )}
    </>
  );
}
