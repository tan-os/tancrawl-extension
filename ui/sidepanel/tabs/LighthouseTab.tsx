import { useEffect, useRef, useState } from "react";
import { sendBackground } from "../../../lib/shared/ui-api";
import { safeFileName } from "../../../lib/shared/sanitization";
import {
  fixPrompt, formatSize, isIssue, parseLighthouse, reportCsv, reportHtml, reportMarkdown, richText, scoreRating, statusLabel, tally,
  type AuditCategory, type AuditItem, type AuditResult, type AuditStatus, type LighthouseReport, type Rating, type Strategy,
} from "../../../lib/shared/lighthouse";
import {
  addToHistory, CATEGORIES, earlierRuns, loadApiKey, loadHistory, runPageSpeed, saveApiKey, saveHistory, testableUrl, unreachableReason,
  type CategoryId, type HistoryEntry,
} from "../../../lib/shared/pagespeed";
import { Icon } from "../icons";
import { Section, type CopyFn } from "./common";

type Mode = "page" | "official";
type Notice = { kind: "ok" | "warn" | "err"; text: string } | null;
/** A report with the untouched JSON it came from, for export. */
type Loaded = { report: LighthouseReport; raw: unknown };
type Reports = Partial<Record<Mode, Loaded>>;

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const KEY_HELP = "https://developers.google.com/speed/docs/insights/v5/get-started#APIKey";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};
const pageName = (url: string) => {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url;
  }
};

async function saveFile(name: string, type: string, text: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([text], { type }));
  try {
    await chrome.downloads.download({ url, filename: name, saveAs: false, conflictAction: "uniquify" });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** Audit text: plain text, code and https links only (reports are untrusted). */
function Rich({ text }: { text: string }) {
  return (
    <>
      {richText(text).map((p, i) =>
        p.url ? <a key={i} href={p.url} target="_blank" rel="noreferrer">{p.text}</a> : p.code ? <code key={i}>{p.text}</code> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

function Gauge({ category, previous }: { category: AuditCategory; previous?: number }) {
  const score = category.score === null ? null : Math.round(category.score * 100);
  const rating = scoreRating(category.score);
  const change = score !== null && previous !== undefined ? score - previous : null;
  return (
    <li className={`lh-gauge ${rating ?? ""}`}>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="20" className="track" />
        {!!score && <circle cx="24" cy="24" r="20" className="arc" pathLength={100} strokeDasharray={`${score} 100`} transform="rotate(-90 24 24)" />}
        <text x="24" y="25" textAnchor="middle" dominantBaseline="middle">{score ?? "–"}</text>
      </svg>
      <span>{category.title}<span className="sr-only">: {score ?? "no score"}</span></span>
      {change !== null && <small title="Compared with the previous run">{change === 0 ? "No change" : `${change > 0 ? "+" : "−"}${Math.abs(change)}`}</small>}
    </li>
  );
}

function MetricList({ metrics }: { metrics: { id: string; title: string; display: string; rating: Rating | null }[] }) {
  return (
    <ul className="lh-metrics">
      {metrics.map((m) => (
        <li key={m.id} className={m.rating ?? ""}>
          <span className="dot" aria-hidden="true" />
          <span>{m.title}</span>
          <b>{m.display}</b>
          {m.rating && <span className="sr-only">({m.rating})</span>}
        </li>
      ))}
    </ul>
  );
}

function Item({ item, onLocate }: { item: AuditItem; onLocate: (selector: string, inspect: boolean) => void }) {
  return (
    <li>
      <div className="lh-item-text">
        <span className="lh-label" title={item.selector ?? item.url ?? item.label}>{item.label}</span>
        {item.detail && <span className="muted">{item.detail}</span>}
      </div>
      {item.selector && (
        <>
          <button className="icon-btn" onClick={() => onLocate(item.selector!, false)} aria-label={`Show on page: ${item.label}`} title="Show on page"><Icon.target /></button>
          <button className="icon-btn" onClick={() => onLocate(item.selector!, true)} aria-label={`Inspect: ${item.label}`} title="Open in the Inspect tab"><Icon.cursor /></button>
        </>
      )}
      {item.url && /^https?:/i.test(item.url) && (
        <a className="icon-btn" href={item.url} target="_blank" rel="noreferrer" aria-label={`Open ${item.label}`} title="Open in a new tab"><Icon.external /></a>
      )}
    </li>
  );
}

const SHOWN = 10;

function Audit({ audit, report, onLocate, onCopy }: { audit: AuditResult; report: LighthouseReport; onLocate: (selector: string, inspect: boolean) => void; onCopy: CopyFn }) {
  const [all, setAll] = useState(false);
  const items = all ? audit.items : audit.items.slice(0, SHOWN);
  return (
    <details className={`lh-audit ${audit.status}`}>
      <summary>
        <span className="dot" aria-hidden="true" />
        <span className="lh-title"><Rich text={audit.title.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")} /><span className="sr-only"> ({statusLabel(audit.status)})</span></span>
        {audit.display && <span className="lh-value" title={audit.display}>{audit.display}</span>}
      </summary>
      <div className="lh-body">
        {audit.description && <p><Rich text={audit.description} /></p>}
        {items.length > 0 && <ul className="lh-items">{items.map((i, k) => <Item key={k} item={i} onLocate={onLocate} />)}</ul>}
        {audit.items.length > items.length && <button className="link-btn" onClick={() => setAll(true)}>Show all {audit.items.length}</button>}
        {isIssue(audit) && <button className="with-icon" onClick={() => onCopy(fixPrompt(report, audit), "fix prompt")}><Icon.sparkle />Copy fix prompt</button>}
      </div>
    </details>
  );
}

const FILTERS: { id: string; title: string; statuses: AuditStatus[] }[] = [
  { id: "issues", title: "Issues", statuses: ["fail", "warn", "error"] },
  { id: "info", title: "Info", statuses: ["info"] },
  { id: "manual", title: "Check by hand", statuses: ["manual"] },
  { id: "passed", title: "Passed", statuses: ["pass"] },
  { id: "na", title: "Not applicable", statuses: ["na"] },
];
const ORDER: AuditStatus[] = ["fail", "warn", "error", "info", "manual", "pass", "na"];

function Report({ loaded, history, onCopy, onNotice, onLocate }: { loaded: Loaded; history: HistoryEntry[]; onCopy: CopyFn; onNotice: (n: Notice) => void; onLocate: (selector: string, inspect: boolean) => void }) {
  const { report, raw } = loaded;
  const [filter, setFilter] = useState(FILTERS[0]!);
  const menu = useRef<HTMLDetailsElement>(null);
  const audits = report.categories.flatMap((c) => c.audits);
  const issues = audits.filter(isIssue).length;
  const previous = earlierRuns(history, report)[0];
  const shown = report.categories
    .map((c) => ({ ...c, audits: c.audits.filter((a) => filter.statuses.includes(a.status)).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) }))
    .filter((c) => c.audits.length);

  const save = async (ext: "json" | "html" | "md" | "csv") => {
    if (menu.current) menu.current.open = false;
    const [type, text] = {
      json: () => ["application/json", JSON.stringify(raw, null, 2)] as const,
      html: () => ["text/html", reportHtml(report)] as const,
      md: () => ["text/markdown", reportMarkdown(report)] as const,
      csv: () => ["text/csv", reportCsv(report)] as const,
    }[ext]();
    const name = `${safeFileName(pageName(report.url), "page")}-${report.source === "page" ? "audit" : "lighthouse"}.${ext}`;
    try {
      await saveFile(name, type, text);
      onNotice({ kind: "ok", text: `Saved ${name}.` });
    } catch (e) {
      onNotice({ kind: "err", text: `Could not save the report: ${message(e)}` });
    }
  };

  return (
    <>
      <div className="lh-source">
        <b title={report.url}>{pageName(report.url)}</b>
        <span className="muted">
          {report.source === "page" ? "On-page audit" : `Lighthouse ${report.version ?? ""}`}
          {report.strategy ? ` · ${report.strategy === "mobile" ? "Mobile" : "Desktop"}` : ""} · {when(report.at)}
        </span>
      </div>
      {report.warnings.map((w, i) => <div key={i} className="notice warn"><Rich text={w} /></div>)}
      {report.source === "page" ? (
        <ul className="lh-tallies">
          {report.categories.map((c) => {
            const t = tally(c);
            return <li key={c.id}><b>{t.passed}<span className="muted"> / {t.total}</span></b><span>{c.title}</span></li>;
          })}
        </ul>
      ) : (
        <ul className="lh-gauges">{report.categories.map((c) => <Gauge key={c.id} category={c} previous={previous?.scores[c.id]} />)}</ul>
      )}
      <div className="row">
        <button className="primary with-icon" disabled={!issues} onClick={() => onCopy(fixPrompt(report), "fix prompt")}><Icon.sparkle />Copy AI fix prompt</button>
        <details className="menu" ref={menu}>
          <summary className="menu-btn"><Icon.download />Export</summary>
          <div className="menu-list">
            <button onClick={() => save("html")}>Web page <span className="n">.html</span></button>
            <button onClick={() => save("json")}>Data <span className="n">.json</span></button>
            <button onClick={() => save("md")}>Markdown <span className="n">.md</span></button>
            <button onClick={() => save("csv")}>Spreadsheet <span className="n">.csv</span></button>
            <button onClick={() => { if (menu.current) menu.current.open = false; onCopy(reportMarkdown(report), "report"); }}>Copy as Markdown</button>
          </div>
        </details>
      </div>
      {report.metrics.length > 0 && <Section title="Metrics" icon={<Icon.motion />} onCopy={onCopy} defaultOpen><MetricList metrics={report.metrics} /></Section>}
      {report.field && (
        <Section title={report.field.scope === "page" ? "Real visitors: this page" : "Real visitors: whole site"} icon={<Icon.globe />} onCopy={onCopy} defaultOpen>
          <p className="muted lh-small">Chrome visitors over the last 28 days. 75% of visits were this fast or faster.</p>
          {report.field.metrics.map((m) => (
            <div key={m.id}>
              <MetricList metrics={[m]} />
              <div className="lh-dist" role="img" aria-label={["Good", "Needs improvement", "Poor"].map((l, i) => `${l} ${Math.round((m.distribution[i] ?? 0) * 100)}%`).join(", ")}>
                {["good", "average", "poor"].map((r, i) => <span key={r} className={r} style={{ flexGrow: m.distribution[i] ?? 0 }} />)}
              </div>
            </div>
          ))}
        </Section>
      )}
      {!!(report.frames?.length || report.screenshot) && (
        <Section title="How it loaded" icon={<Icon.film />} onCopy={onCopy}>
          {!!report.frames?.length && <ol className="lh-frames">{report.frames.map((f, i) => <li key={i}><img src={f.image} alt={`Page at ${f.at}`} /><span>{f.at}</span></li>)}</ol>}
          {report.screenshot && <img className="lh-shot" src={report.screenshot} alt="Page when it finished loading" />}
        </Section>
      )}
      {!!report.resources?.length && (
        <Section title="Page weight" icon={<Icon.file />} onCopy={onCopy}>
          <table>
            <thead><tr><th>Type</th><th>Files</th><th>Size</th></tr></thead>
            <tbody>{report.resources.map((g) => <tr key={g.type}><td>{g.type}</td><td>{g.count}</td><td>{g.bytes ? formatSize(g.bytes) : "Unknown"}{!!g.bytes && !!g.unknown && ` + ${g.unknown} unknown`}</td></tr>)}</tbody>
          </table>
        </Section>
      )}
      <div className="chips" role="group" aria-label="Show">
        {FILTERS.map((f) => {
          const n = audits.filter((a) => f.statuses.includes(a.status)).length;
          return (n > 0 || f.id === "issues") && <button key={f.id} aria-pressed={filter.id === f.id} onClick={() => setFilter(f)}>{f.title}<span className="n"> {n}</span></button>;
        })}
      </div>
      {!shown.length && <p className="muted">No issues found by these checks.</p>}
      {shown.map((c) => (
        <Section key={`${filter.id}:${c.id}`} title={`${c.title} (${c.audits.length})`} icon={<Icon.info />} onCopy={onCopy} defaultOpen>
          <div className="lh-audits">{c.audits.map((a) => <Audit key={a.id} audit={a} report={report} onLocate={onLocate} onCopy={onCopy} />)}</div>
        </Section>
      ))}
    </>
  );
}

function ApiKey({ saved, onSave }: { saved: boolean; onSave: (key: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  if (saved && !editing)
    return (
      <div className="row lh-small">
        <span className="muted">API key saved</span>
        <button className="link-btn" onClick={() => setEditing(true)}>Change</button>
        <button className="link-btn" onClick={() => void onSave("")}>Remove</button>
      </div>
    );
  return (
    <form
      className="lh-key"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(value.trim()).then(() => {
          setValue("");
          setEditing(false);
        });
      }}
    >
      <label htmlFor="lh-key">Google API key</label>
      <div className="lh-key-row">
        <input id="lh-key" type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" disabled={!value.trim()}>Save</button>
      </div>
      <p className="muted lh-small">
        Google requires a free key for this. <a href={KEY_HELP} target="_blank" rel="noreferrer">Get a key</a>. It's stored in this browser and sent only to Google.
      </p>
    </form>
  );
}

export function LighthouseTab({ tabId, hidden, onCopy, onNotice, onInspect }: { tabId: number; hidden: boolean; onCopy: CopyFn; onNotice: (n: Notice) => void; onInspect: () => void }) {
  const [mode, setMode] = useState<Mode>("page");
  const [byTab, setByTab] = useState<Record<number, Reports>>({});
  const [busy, setBusy] = useState<{ tabId: number; mode: Mode } | null>(null);
  const [tabUrl, setTabUrl] = useState<{ tabId: number; url: string } | null>(null);
  const [strategy, setStrategy] = useState<Strategy>("mobile");
  const [categories, setCategories] = useState<CategoryId[]>(["performance", "accessibility", "best-practices", "seo"]);
  const [keepQuery, setKeepQuery] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const abort = useRef<AbortController | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadApiKey().then(setApiKey);
    void loadHistory().then(setHistory);
    return () => abort.current?.abort();
  }, []);

  // Follow the tab's address; an on-page audit is out of date after a navigation.
  useEffect(() => {
    let cancelled = false;
    const read = () => chrome.tabs.get(tabId).then((t) => !cancelled && setTabUrl({ tabId, url: t.url ?? "" }), () => {});
    void read();
    const onUpdated = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (id !== tabId) return;
      if (info.status === "loading") setByTab((m) => ({ ...m, [id]: { ...m[id], page: undefined } }));
      void read();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      cancelled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [tabId]);

  const url = tabUrl?.tabId === tabId ? tabUrl.url : "";
  const blocked = url ? unreachableReason(url) : "Click the extension's toolbar icon on this tab first, so it can read the page's address.";
  const target = blocked ? "" : testableUrl(url, keepQuery);
  const loaded = byTab[tabId]?.[mode];
  const running = busy?.mode === mode && busy.tabId === tabId;

  const store = (id: number, m: Mode, value: Loaded) => setByTab((all) => ({ ...all, [id]: { ...all[id], [m]: value } }));
  const remember = async (report: LighthouseReport) => {
    const next = addToHistory(await loadHistory(), report);
    setHistory(next);
    await saveHistory(next);
  };

  const auditPage = async () => {
    onNotice(null);
    setBusy({ tabId, mode: "page" });
    const r = (await sendBackground({ type: "wec/audit", tabId })) as { ok: true; data?: LighthouseReport } | { ok: false; error: string };
    setBusy(null);
    if (r.ok && r.data) store(tabId, "page", { report: r.data, raw: r.data });
    else onNotice({ kind: "err", text: r.ok ? "The page returned no data." : r.error });
  };

  const runOfficial = async () => {
    onNotice(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy({ tabId, mode: "official" });
    try {
      const result = await runPageSpeed({ url: target, strategy, categories, apiKey, signal: ctrl.signal });
      store(tabId, "official", result);
      await remember(result.report);
    } catch (e) {
      onNotice(ctrl.signal.aborted ? null : { kind: "err", text: message(e) });
    } finally {
      setBusy(null);
      abort.current = null;
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    onNotice(null);
    try {
      if (f.size > MAX_IMPORT_BYTES) throw new Error("This file is too large to be a Lighthouse report.");
      let raw: unknown;
      try {
        raw = JSON.parse(await f.text());
      } catch (e) {
        throw new Error("This file is not a Lighthouse report. In Lighthouse, choose “Save as JSON”.", { cause: e });
      }
      const report = parseLighthouse(raw);
      store(tabId, "official", { report, raw });
      await remember(report);
    } catch (e) {
      onNotice({ kind: "err", text: message(e) });
    }
  };

  const locate = async (selector: string, inspect: boolean) => {
    const r = await sendBackground({ type: "wec/locate", tabId, selector, inspect });
    onNotice(r.ok ? null : { kind: "err", text: r.error });
    if (r.ok && inspect) onInspect();
  };

  const runs = loaded && mode === "official" ? history.filter((h) => h.strategy === loaded.report.strategy && h.url === historyUrl(loaded.report.url)) : [];

  return (
    <div className="lh" hidden={hidden}>
      <div className="lh-modes" role="group" aria-label="Report type">
        <button aria-pressed={mode === "page"} onClick={() => setMode("page")}>This page</button>
        <button aria-pressed={mode === "official"} onClick={() => setMode("official")}>Official Lighthouse</button>
      </div>
      {mode === "page" ? (
        <div className="lh-start">
          <p className="muted">Checks the page as it is now, including local and logged-in pages. These are not official Lighthouse scores.</p>
          <button className="primary" disabled={!!busy} onClick={auditPage}>{running ? "Auditing…" : loaded ? "Audit again" : "Audit this page"}</button>
        </div>
      ) : (
        <div className="lh-start">
          {blocked ? (
            <div className="notice warn">{blocked}</div>
          ) : (
            <>
              <p className="muted">Google opens this address on its own servers, logged out, and scores it:</p>
              <code className="lh-url">{target}</code>
              {new URL(url).search && <label className="check"><input type="checkbox" checked={keepQuery} onChange={(e) => setKeepQuery(e.target.checked)} /> Include the part after “?” (may contain private details)</label>}
              <div className="chips" role="group" aria-label="Device">
                {(["mobile", "desktop"] as const).map((s) => <button key={s} aria-pressed={strategy === s} onClick={() => setStrategy(s)}>{s === "mobile" ? "Mobile" : "Desktop"}</button>)}
              </div>
              <details className="lh-cats">
                <summary>Categories ({categories.length} of {CATEGORIES.length})</summary>
                {CATEGORIES.map((c) => (
                  <label className="check" key={c.id}>
                    <input type="checkbox" checked={categories.includes(c.id)} onChange={(e) => setCategories(CATEGORIES.map((x) => x.id).filter((id) => (id === c.id ? e.target.checked : categories.includes(id))))} /> {c.title}
                  </label>
                ))}
              </details>
              <ApiKey saved={!!apiKey} onSave={async (k) => { await saveApiKey(k); setApiKey(k); }} />
            </>
          )}
          <div className="row">
            {!blocked && <button className="primary" disabled={!!busy || !apiKey || !categories.length} onClick={runOfficial}>{running ? "Running…" : "Run Lighthouse"}</button>}
            {running && <button onClick={() => abort.current?.abort()}>Cancel</button>}
            <button disabled={running} onClick={() => file.current?.click()}>Import report</button>
            <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Lighthouse report file" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          {running && <p className="muted lh-small" role="status">This usually takes 15 to 60 seconds.</p>}
          <p className="muted lh-small">
            Import a report saved as JSON from Lighthouse in Chrome's developer tools.
            {!blocked && <> No key? <a href={`https://pagespeed.web.dev/analysis?${new URLSearchParams({ url: target, form_factor: strategy })}`} target="_blank" rel="noreferrer">Open this page in PageSpeed Insights</a>.</>}
          </p>
        </div>
      )}
      {loaded && <Report key={loaded.report.at + mode} loaded={loaded} history={history} onCopy={onCopy} onNotice={onNotice} onLocate={locate} />}
      {runs.length > 1 && (
        <Section title={`History (${runs.length})`} icon={<Icon.refresh />} onCopy={onCopy}>
          <table>
            <thead><tr><th>Run</th>{CATEGORIES.filter((c) => runs.some((r) => c.id in r.scores)).map((c) => <th key={c.id} title={c.title}>{c.title.split(" ").map((w) => w.slice(0, 4)).join(" ")}</th>)}</tr></thead>
            <tbody>
              {runs.map((r) => <tr key={r.at}><td>{when(r.at)}</td>{CATEGORIES.filter((c) => runs.some((x) => c.id in x.scores)).map((c) => <td key={c.id}>{r.scores[c.id] ?? "–"}</td>)}</tr>)}
            </tbody>
          </table>
          <button onClick={() => { setHistory([]); void saveHistory([]); }}>Clear history for all pages</button>
        </Section>
      )}
    </div>
  );
}

function historyUrl(url: string): string {
  try {
    return testableUrl(url);
  } catch {
    return url;
  }
}
