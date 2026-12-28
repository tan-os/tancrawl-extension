import { useCallback, useEffect, useRef, useState } from "react";
import { isContentEvent, storageKeys, type FloatAction } from "../../lib/shared/messages";
import { metaKey } from "../../lib/shared/capture-store";
import {
  DEFAULT_EXPORT_OPTIONS,
  type CaptureSettings,
  type ElementCapture,
  type ExportOptions,
  type PageInfo,
  type TabInspectionState,
} from "../../lib/shared/types";
import { buildClipboardText } from "../../lib/shared/export-format";
import { cloneFileName, type ExportProgress } from "../../lib/shared/export-runner";
import { copyText, exportZip, getActiveTabId, loadCapture, loadSettings, saveSettings, screenshotElement, sendBackground, sendContent } from "../../lib/shared/ui-api";
import { InspectTab } from "./tabs/InspectTab";
import { CloneTab, type CloneResult } from "./tabs/CloneTab";
import { Icon } from "./icons";
import { StylesTab } from "./tabs/StylesTab";
import { AssetsTab } from "./tabs/AssetsTab";
import { LighthouseTab } from "./tabs/LighthouseTab";
import { SettingsTab } from "./tabs/SettingsTab";

const TABS = ["inspect", "clone", "styles", "assets", "lighthouse"] as const;
const TAB_ICONS = { inspect: Icon.inspect, clone: Icon.copy, styles: Icon.palette, assets: Icon.image, lighthouse: Icon.gauge };
type TabName = (typeof TABS)[number] | "settings";

type Notice = { kind: "ok" | "warn" | "err"; text: string } | null;

const params = new URLSearchParams(location.search);

function fixedTabId(): number | undefined {
  const v = params.get("tabId");
  return v ? Number(v) : undefined;
}

/** "floating": this page runs inside the draggable in-page panel instead of the browser side panel. */
const FLOATING = params.get("mode") === "floating";
const START_ACTION = params.get("action") as FloatAction | null;

export function SidePanel() {
  const [tabId, setTabId] = useState<number | undefined>(fixedTabId());
  const [capture, setCapture] = useState<ElementCapture | null>(null);
  const [state, setState] = useState<TabInspectionState>({ active: false, hasSelection: false, stale: false });
  const [settings, setSettings] = useState<CaptureSettings | null>(null);
  const [tab, setTab] = useState<TabName>(START_ACTION ? "clone" : "inspect");
  const [notice, setNotice] = useState<Notice>(null);
  const [fallbackText, setFallbackText] = useState<string | null>(null);
  const [options, setOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const captureIdRef = useRef<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [warm, setWarm] = useState(START_ACTION !== "clone-cold");
  const [cloneResult, setCloneResult] = useState<CloneResult | null>(null);
  const [pageHost, setPageHost] = useState("");
  // Page-wide overview (Assets + Styles tabs), remembered for the tab it was read from.
  const [page, setPage] = useState<{ tabId: number; info: PageInfo | null; loading: boolean; error: string | null } | null>(null);
  const current = page && page.tabId === tabId ? page : null;
  const pageInfo = current?.info ?? null;
  const pageLoading = !!current?.loading;
  const pageError = current?.error ?? null;
  // Mounted on first use, then kept so reports survive switching tabs.
  const [lighthouseUsed, setLighthouseUsed] = useState(false);
  const autoCloneRef = useRef(false);

  // Accept a capture; reset export choices when it is a new one.
  const receiveCapture = useCallback((c: ElementCapture | null) => {
    setCapture(c);
    if (c && c.id !== captureIdRef.current) {
      setOptions((o) => ({ ...o, selectedAssetIds: c.assets.filter((a) => a.selected).map((a) => a.id), selectedScriptUrls: [] }));
      setFallbackText(null);
    }
    captureIdRef.current = c?.id ?? null;
  }, []);

  // Track the active tab of this window unless pinned with ?tabId=.
  useEffect(() => {
    if (fixedTabId() !== undefined) return;
    void getActiveTabId().then(setTabId);
    const onActivated = (info: chrome.tabs.OnActivatedInfo) => setTabId(info.tabId);
    chrome.tabs.onActivated.addListener(onActivated);
    return () => chrome.tabs.onActivated.removeListener(onActivated);
  }, []);

  useEffect(() => {
    void loadSettings().then(setSettings);
    void chrome.storage.session.get("ui:openTab").then((v) => {
      if (v["ui:openTab"] === "settings") {
        setTab("settings");
        void chrome.storage.session.remove("ui:openTab");
      }
    });
  }, []);

  // Load + subscribe to capture/state for the current tab.
  useEffect(() => {
    if (tabId === undefined) return;
    let cancelled = false;
    void loadCapture(tabId).then((c) => !cancelled && receiveCapture(c));
    const sk = storageKeys.state(tabId);
    void chrome.storage.session.get(sk).then((v) => !cancelled && v[sk] && setState(v[sk] as TabInspectionState));

    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "session") return;
      if (changes[sk]?.newValue) setState(changes[sk].newValue as TabInspectionState);
      const mk = metaKey(tabId);
      if (changes[mk]?.newValue) void loadCapture(tabId).then((c) => !cancelled && c && receiveCapture(c));
    };
    // Captures too large for storage.session arrive directly from the content script.
    const onMessage = (msg: unknown, sender: chrome.runtime.MessageSender) => {
      if (sender.id !== chrome.runtime.id || sender.tab?.id !== tabId || !isContentEvent(msg)) return;
      if (msg.type === "wec/event/capture") receiveCapture(msg.capture);
      if (msg.type === "wec/event/error") setNotice({ kind: "err", text: msg.message });
    };
    chrome.storage.onChanged.addListener(onStorage);
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [tabId, receiveCapture]);

  const loadPageInfo = useCallback(async () => {
    if (tabId === undefined) return;
    setPage({ tabId, info: null, loading: true, error: null });
    const r = (await sendBackground({ type: "wec/page-info", tabId })) as { ok: true; data?: PageInfo } | { ok: false; error: string };
    setPage({ tabId, info: r.ok ? (r.data ?? null) : null, loading: false, error: r.ok ? (r.data ? null : "The page returned no data.") : r.error });
  }, [tabId]);

  // A navigation in the tab makes the overview stale.
  useEffect(() => {
    if (tabId === undefined) return;
    const onUpdated = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (id === tabId && info.status === "loading") setPage((p) => (p?.tabId === id ? null : p));
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => chrome.tabs.onUpdated.removeListener(onUpdated);
  }, [tabId]);

  const openTab = (t: TabName) => {
    setTab(t);
    if (t === "lighthouse") setLighthouseUsed(true);
    if ((t === "assets" || t === "styles") && !pageInfo && !pageLoading) void loadPageInfo();
  };

  /** Side panel → floating in-page panel (the side panel closes). */
  const popOut = async (action?: FloatAction) => {
    if (tabId === undefined) return;
    const r = await sendBackground({ type: "wec/float", tabId, ...(action ? { action } : {}) });
    if (!r.ok) setNotice({ kind: "err", text: r.error });
  };

  /** Floating panel → browser side panel. sidePanel.open must run inside the click gesture. */
  const dock = () => {
    if (tabId === undefined) return;
    chrome.sidePanel.open({ tabId }).then(
      () => void sendBackground({ type: "wec/dock", tabId }),
      (e: unknown) => setNotice({ kind: "err", text: `Could not open the side panel: ${e instanceof Error ? e.message : String(e)}. Click the extension's toolbar icon instead.` }),
    );
  };

  const updateSettings = useCallback(async (s: CaptureSettings) => {
    setSettings(s);
    await saveSettings(s);
  }, []);

  const content = async (type: "wec/content/parent" | "wec/content/child" | "wec/content/clear" | "wec/content/pick") => {
    if (tabId === undefined) return;
    if (type === "wec/content/pick" && !state.active) {
      const r = await sendBackground({ type: "wec/start", tabId });
      if (!r.ok) setNotice({ kind: "err", text: r.error });
      return;
    }
    const r = await sendContent(tabId, { type });
    if (!r.ok) setNotice({ kind: "err", text: r.error });
    else if (type === "wec/content/clear") receiveCapture(null);
  };

  const refresh = async () => {
    if (tabId === undefined || !settings) return;
    const r = await sendContent(tabId, { type: "wec/content/refresh", settings });
    setNotice(r.ok ? { kind: "ok", text: "Capture refreshed." } : { kind: "err", text: r.error });
  };

  const copy = async (text: string, label: string) => {
    const r = await copyText(text);
    if (r.ok) {
      setFallbackText(null);
      setNotice({ kind: "ok", text: `Copied ${label} (${Math.max(1, Math.round(text.length / 1024))} KB).` });
    } else {
      setFallbackText(text);
      setNotice({ kind: "err", text: `Clipboard unavailable (${r.error}). Select the text below and copy it manually.` });
    }
  };

  // Page host for the Clone tab card.
  useEffect(() => {
    if (tabId === undefined) return;
    chrome.tabs
      .get(tabId)
      .then((t) => setPageHost(t.url ? new URL(t.url).host : ""))
      .catch(() => setPageHost(""));
  }, [tabId, capture]);

  /**
   * One click: capture <body> of the tab, then export everything as a ZIP.
   * From the browser side panel this first pops out to the floating panel:
   * the side panel narrows the page's viewport, which would change its layout.
   */
  const clonePage = async () => {
    if (tabId === undefined || !settings) return;
    if (!FLOATING) {
      setNotice({ kind: "ok", text: "Opening the floating panel to clone the page at its full width…" });
      await popOut(warm ? "clone" : "clone-cold");
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setCloning(true);
    setCloneResult(null);
    setNotice(null);
    try {
      if (!state.active) {
        const r = await sendBackground({ type: "wec/start", tabId });
        if (!r.ok) throw new Error(r.error);
      }
      const pageSettings: CaptureSettings = { ...settings, htmlMode: "minimal" };
      setProgress({ phase: "assets", done: 0, total: 1, message: warm ? "Recording the page and its animations (this can take a few minutes)…" : "Capturing the page…" });
      const r = await sendContent<ElementCapture>(tabId, { type: "wec/content/capture-page", settings: pageSettings, warm });
      if (!r.ok || !r.data) throw new Error(r.ok ? "Capture returned no data." : r.error);
      if (ctrl.signal.aborted) throw new Error("Export cancelled.");
      const cap = r.data;
      receiveCapture(cap);
      const selectedAssetIds = cap.assets.filter((a) => a.selected).map((a) => a.id);
      const res = await exportZip(tabId, cap, { ...options, selectedAssetIds, selectedScriptUrls: [] }, setProgress, ctrl.signal, cloneFileName(cap));
      setCloneResult({ filename: res.filename, nodes: cap.element.nodeCount, assets: res.assetsDownloaded, failed: res.assetsFailed });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setCloning(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  // Floating panel opened by "Clone" in the side panel: start the clone once ready (one shot).
  const cloneRef = useRef(clonePage);
  useEffect(() => {
    cloneRef.current = clonePage;
  });
  useEffect(() => {
    if (!FLOATING || !START_ACTION || autoCloneRef.current || tabId === undefined || !settings) return;
    const timer = setTimeout(() => {
      autoCloneRef.current = true;
      void cloneRef.current();
    }, 0);
    return () => clearTimeout(timer);
  }, [tabId, settings]);

  const ancestor = async (levels: number) => {
    if (tabId === undefined) return;
    const r = await sendContent(tabId, { type: "wec/content/ancestor", levels });
    if (!r.ok) setNotice({ kind: "err", text: r.error });
  };

  const screenshot = async () => {
    if (tabId === undefined || !capture) return;
    const r = await screenshotElement(tabId, capture);
    setNotice(r.ok ? { kind: "ok", text: `Saved screenshot ${r.filename}.` } : { kind: "err", text: r.error });
  };

  const download = async () => {
    if (!capture || tabId === undefined) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setNotice(null);
    try {
      const r = await exportZip(tabId, capture, options, setProgress, ctrl.signal);
      setNotice({
        kind: r.assetsFailed ? "warn" : "ok",
        text: `Downloaded ${r.filename}: ${r.assetsDownloaded} asset(s) included${r.assetsFailed ? `, ${r.assetsFailed} could not be downloaded and keep their original URLs` : ""}.`,
      });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
  };

  const tabLabel = (t: TabName) => t.charAt(0).toUpperCase() + t.slice(1);
  const hierarchy = (capture?.element.hierarchy ?? []).filter((h) => !/^html\b/.test(h));

  return (
    <div className={`panel${FLOATING ? " floating" : ""}`}>
      <header>
        <div className="topbar">
          <button className={`icon-btn${state.active ? " active" : ""}`} onClick={() => content("wec/content/pick")} aria-label={state.active ? "Pick element" : "Start Inspecting"} title={state.active ? "Pick element" : "Start Inspecting (Alt+Shift+I)"}>
            <Icon.cursor />
          </button>
          <button className="icon-btn" onClick={() => content("wec/content/parent")} disabled={!capture} aria-label="Inspect parent" title="Inspect parent"><Icon.up /></button>
          <button className="icon-btn" onClick={() => content("wec/content/child")} disabled={!capture} aria-label="Inspect child" title="Inspect child"><Icon.down /></button>
          <button className="icon-btn" onClick={refresh} disabled={!capture} aria-label="Refresh capture" title="Refresh capture"><Icon.refresh /></button>
          <button className="icon-btn" onClick={() => content("wec/content/clear")} disabled={!capture} aria-label="Clear selection" title="Clear selection"><Icon.x /></button>
          {state.active && tabId !== undefined && (
            <button className="icon-btn" onClick={() => sendBackground({ type: "wec/stop", tabId })} aria-label="Stop" title="Stop inspecting"><Icon.stop /></button>
          )}
          {FLOATING ? (
            <button className="icon-btn" onClick={dock} aria-label="Dock to side panel" title="Dock to the browser side panel"><Icon.dock /></button>
          ) : (
            <button className="icon-btn" onClick={() => popOut()} disabled={tabId === undefined} aria-label="Pop out to floating window" title="Pop out to a floating, draggable window"><Icon.popout /></button>
          )}
          <button className={`icon-btn${tab === "settings" ? " active" : ""}`} onClick={() => openTab(tab === "settings" ? "inspect" : "settings")} aria-label="Settings" title="Settings"><Icon.gear /></button>
        </div>
        {capture && tab === "inspect" && (
          <>
            <div className="elhead">
              <button className="icon-btn" onClick={() => content("wec/content/clear")} aria-label="Back to picking" title="Clear selection and pick again"><Icon.back /></button>
              <span className="chip" title={capture.element.selector}>{capture.element.summary.label}</span>
              <span className="dims">{capture.element.rect.width}px × {capture.element.rect.height}px</span>
              <span className="spacer" />
              <button className="icon-btn boxed" onClick={() => copy(buildClipboardText(capture, "html-css", options.interactionNotes), "HTML + CSS")} aria-label="Copy element (HTML + CSS)" title="Copy HTML + CSS"><Icon.code /></button>
              <button className="icon-btn boxed" onClick={screenshot} aria-label="Screenshot element" title="Save a PNG screenshot of the element"><Icon.camera /></button>
              <button className="icon-btn boxed" onClick={download} disabled={!!progress} aria-label="Download ZIP" title="Download ZIP export"><Icon.download /></button>
            </div>
            {hierarchy.length > 0 && (
              <nav className="crumbs" aria-label="Ancestors">
                {hierarchy.slice(-5).map((h, i, arr) => {
                  const levels = arr.length - i;
                  const [tagPart, ...cls] = h.split(".");
                  return (
                    <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {i > 0 && <span className="sep">›</span>}
                      <button onClick={() => ancestor(levels)} title={`Select ${h}`}>
                        {tagPart}
                        {cls.length > 0 && <span className="cls">.{cls[0]}</span>}
                      </button>
                    </span>
                  );
                })}
              </nav>
            )}
          </>
        )}
      </header>
      <div className="notices">
        {state.stale && capture && <div className="notice warn">The element changed on the page since it was captured. Use “Refresh capture”.</div>}
        {state.error && !capture && <div className="notice err">{state.error}</div>}
        {notice && <div className={`notice ${notice.kind}`} role="status">{notice.text}</div>}
        {progress && !cloning && (
          <div className="card" style={{ padding: 8 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>{progress.message}</span>
              <button onClick={() => abortRef.current?.abort()}>Cancel</button>
            </div>
            <progress value={progress.done} max={progress.total || 1} />
          </div>
        )}
        {fallbackText !== null && (
          <textarea readOnly rows={8} value={fallbackText} onFocus={(e) => e.currentTarget.select()} aria-label="Captured text to copy manually" />
        )}
      </div>
      <main>
        {tab === "settings" ? (
          settings && <SettingsTab settings={settings} onChange={updateSettings} />
        ) : tab === "clone" ? (
          <CloneTab
            pageHost={pageHost}
            busy={cloning}
            progress={progress}
            warm={warm}
            setWarm={setWarm}
            onClone={clonePage}
            onCancel={() => {
              abortRef.current?.abort();
              // Ends a recording in progress.
              if (tabId !== undefined) void sendContent(tabId, { type: "wec/content/stop" });
            }}
            result={cloneResult}
            floating={FLOATING}
          />
        ) : tab === "styles" ? (
          <StylesTab info={pageInfo} loading={pageLoading} error={pageError} onReload={loadPageInfo} capture={capture} onCopy={copy} onNotice={(kind, text) => setNotice({ kind, text })} />
        ) : tab === "assets" ? (
          <AssetsTab info={pageInfo} loading={pageLoading} error={pageError} onReload={loadPageInfo} onCopy={copy} onNotice={(kind, text) => setNotice({ kind, text })} />
        ) : tab === "lighthouse" ? null : !capture ? (
          <div className="empty">
            <h2>No element captured for this tab yet.</h2>
            <p>Start inspecting, hover the page to see each element's font, colors and spacing, then click to capture it. ↑/↓ move to the parent or child; Esc stops.</p>
            {!state.active && <button className="primary" onClick={() => content("wec/content/pick")}>Start Inspecting</button>}
          </div>
        ) : (
          <InspectTab capture={capture} onCopy={copy} notes={options.interactionNotes} onOpenTab={openTab} />
        )}
        {lighthouseUsed && tabId !== undefined && (
          <LighthouseTab tabId={tabId} hidden={tab !== "lighthouse"} onCopy={copy} onNotice={(n) => setNotice(n)} onInspect={() => openTab("inspect")} />
        )}
      </main>
      <footer className="bottombar">
        <div className="statusbar">
          <span>{capture ? `${capture.element.nodeCount} element${capture.element.nodeCount === 1 ? "" : "s"}` : state.active ? "Inspecting…" : "Idle"}</span>
          <span>Alt+Shift+I to inspect</span>
        </div>
        <nav className="tabs" role="tablist" aria-label="Views">
          {TABS.map((t) => {
            const TabIcon = TAB_ICONS[t];
            const label = tabLabel(t);
            return (
              <button key={t} role="tab" aria-selected={tab === t} aria-label={label} title={label} onClick={() => openTab(t)}>
                <TabIcon />
              </button>
            );
          })}
        </nav>
      </footer>
    </div>
  );
}
