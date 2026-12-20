import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Icon } from "../icons";
import type { ElementCapture, ExportOptions } from "../../../lib/shared/types";

const MAX_SHOWN = 150_000;

/** Renders untrusted captured text safely as text (never as HTML). */
export function Code({ text, label }: { text: string; label?: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > MAX_SHOWN;
  return (
    <div>
      {label && <h3>{label}</h3>}
      <pre>{long && !all ? `${text.slice(0, MAX_SHOWN)}\n… (${Math.round(text.length / 1024)} KB total)` : text || "(empty)"}</pre>
      {long && !all && <button onClick={() => setAll(true)}>Show all</button>}
    </div>
  );
}

export function List({ items, empty }: { items: string[]; empty?: string }) {
  if (!items.length) return empty ? <p className="muted">{empty}</p> : null;
  return (
    <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
      {items.map((i, k) => (
        <li key={k}>{i}</li>
      ))}
    </ul>
  );
}

export interface TabProps {
  capture: ElementCapture;
}

export interface OptionTabProps extends TabProps {
  options: ExportOptions;
  setOptions: Dispatch<SetStateAction<ExportOptions>>;
}

export type CopyFn = (text: string, label: string) => void;

export function Section({
  title,
  icon,
  copy,
  onCopy,
  defaultOpen = false,
  children,
}: {
  title: string;
  icon: ReactNode;
  copy?: string;
  onCopy: CopyFn;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`card section${open ? " open" : ""}`}>
      <div className="shead-row">
        <button className="shead" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="chev"><Icon.chevron /></span>
          <span className="ico">{icon}</span>
          <span className="title">{title}</span>
        </button>
        {copy !== undefined && (
          <button className="icon-btn" style={{ marginRight: 6 }} aria-label={`Copy ${title}`} title={`Copy ${title}`} onClick={() => onCopy(copy, title)}>
            <Icon.copy />
          </button>
        )}
      </div>
      {open && <div className="sbody">{children}</div>}
    </section>
  );
}

const transparent = (c: string) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);

export function Swatch({ color }: { color: string }) {
  return <span className="swatch" style={{ background: transparent(color) ? "repeating-conic-gradient(#e5e7eb 0 25%, #fff 0 50%) 0 0 / 8px 8px" : color }} />;
}

