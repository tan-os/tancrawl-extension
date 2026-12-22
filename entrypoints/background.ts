// Background service worker (WXT entrypoint): opens the side panel from the toolbar, injects the
// inspector on demand (activeTab), relays state, stores captures, and pops the panel out to float.
import { isBackgroundRequest, isContentEvent, storageKeys, type ContentRequest, type FloatAction, type Response } from "../lib/shared/messages";
import { DEFAULT_SETTINGS, UNLIMITED, type CaptureSettings, type TabInspectionState } from "../lib/shared/types";
import { restrictedPageReason } from "../lib/shared/sanitization";
import { deleteCapture, metaKey, putCapture } from "../lib/shared/capture-store";
import { defineBackground } from "wxt/utils/define-background";

/** Built by WXT from entrypoints/inspector.content.ts (registration: "runtime"). */
const INSPECTOR_SCRIPT = "content-scripts/inspector.js";

async function getSettings(): Promise<CaptureSettings> {
  const stored = (await chrome.storage.local.get(storageKeys.settings))[storageKeys.settings] as Partial<CaptureSettings> | undefined;
  // Limits from older versions are ignored: captures are unlimited.
  return { ...DEFAULT_SETTINGS, ...stored, limits: UNLIMITED };
}

async function setState(tabId: number, patch: Partial<TabInspectionState>): Promise<void> {
  const key = storageKeys.state(tabId);
  const prev = ((await chrome.storage.session.get(key))[key] as TabInspectionState | undefined) ?? {
    active: false,
    hasSelection: false,
    stale: false,
  };
  await chrome.storage.session.set({ [key]: { ...prev, ...patch } });
}

async function sendToTab(tabId: number, msg: ContentRequest): Promise<unknown> {
  return chrome.tabs.sendMessage(tabId, msg);
}

async function ensureInjected(tabId: number): Promise<void> {
  try {
    await sendToTab(tabId, { type: "wec/content/ping" });
    return;
  } catch {
    // not injected yet
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: [INSPECTOR_SCRIPT] });
}

async function start(tabId: number): Promise<Response> {
  const tab = await chrome.tabs.get(tabId);
  const reason = restrictedPageReason(tab.url ?? tab.pendingUrl);
  if (reason && !(tab.url === undefined && tab.pendingUrl === undefined)) {
    await setState(tabId, { active: false, error: reason });
    return { ok: false, error: reason };
  }
  try {
    await ensureInjected(tabId);
    await sendToTab(tabId, { type: "wec/content/start", settings: await getSettings() });
    await setState(tabId, { active: true, error: undefined });
    return { ok: true };
  } catch (e) {
    const error =
      `Could not start inspecting this page: ${e instanceof Error ? e.message : String(e)}. ` +
      "Open the extension from the toolbar on the page you want to inspect (access is granted per tab, on request).";
    await setState(tabId, { active: false, error });
    return { ok: false, error };
  }
}

async function stop(tabId: number): Promise<Response> {
  try {
    await sendToTab(tabId, { type: "wec/content/stop" });
  } catch {
    // page navigated or script not injected: overlays are already gone
  }
  await setState(tabId, { active: false });
  return { ok: true };
}

/** Inject the inspector if needed, then ask it to read or act on the page. */
async function askPage(tabId: number, msg: ContentRequest): Promise<Response<unknown>> {
  const tab = await chrome.tabs.get(tabId);
  const reason = restrictedPageReason(tab.url ?? tab.pendingUrl);
  if (reason) return { ok: false, error: reason };
  try {
    await ensureInjected(tabId);
    return (await sendToTab(tabId, msg)) as Response<unknown>;
  } catch (e) {
    return {
      ok: false,
      error: `Could not read this page: ${e instanceof Error ? e.message : String(e)}. Click the extension's toolbar icon on this tab to grant access.`,
    };
  }
}

type SidePanelWithClose = typeof chrome.sidePanel & { close?: (o: { windowId?: number; tabId?: number }) => Promise<void> };

async function closeSidePanel(windowId: number): Promise<void> {
  const sp = chrome.sidePanel as SidePanelWithClose;
  if (sp.close) {
    try {
      await sp.close({ windowId });
      return;
    } catch {
      // fall through
    }
  }
  // Browsers without sidePanel.close (Chrome < 141): disabling the panel closes it.
  await chrome.sidePanel.setOptions({ enabled: false });
  await chrome.sidePanel.setOptions({ enabled: true });
}

/** Pop the panel out: floating panel in the page, then close the browser side panel. */
async function float(tabId: number, action?: FloatAction): Promise<Response> {
  const tab = await chrome.tabs.get(tabId);
  const reason = restrictedPageReason(tab.url ?? tab.pendingUrl);
  if (reason) return { ok: false, error: reason };
  try {
    await ensureInjected(tabId);
    const query = new URLSearchParams({ tabId: String(tabId), mode: "floating", ...(action ? { action } : {}) });
    await sendToTab(tabId, { type: "wec/content/float", src: chrome.runtime.getURL(`sidepanel.html?${query}`) });
  } catch (e) {
    return { ok: false, error: `Could not open the floating panel: ${e instanceof Error ? e.message : String(e)}` };
  }
  await closeSidePanel(tab.windowId).catch(() => {});
  return { ok: true };
}

async function isActive(tabId: number): Promise<boolean> {
  try {
    const r = (await sendToTab(tabId, { type: "wec/content/ping" })) as { data?: { active?: boolean } };
    return !!r?.data?.active;
  } catch {
    return false;
  }
}

export default defineBackground({
  type: "module",
  main() {
    chrome.runtime.onMessage.addListener((msg: unknown, sender, reply) => {
      if (sender.id !== chrome.runtime.id) return false;

      // Events from content scripts.
      if (sender.tab?.id !== undefined && isContentEvent(msg)) {
        const tabId = sender.tab.id;
        void (async () => {
          switch (msg.type) {
            case "wec/event/capture": {
              // Full capture in IndexedDB; small metadata in storage.session notifies the UI.
              try {
                const meta = await putCapture(tabId, msg.capture);
                await chrome.storage.session.set({ [metaKey(tabId)]: meta, [storageKeys.lastCaptureTab]: tabId });
              } catch (e) {
                await setState(tabId, { error: `Could not store the capture: ${e instanceof Error ? e.message : String(e)}` });
                break;
              }
              await setState(tabId, { hasSelection: true, stale: false, error: undefined });
              break;
            }
            case "wec/event/state":
              await setState(tabId, { active: msg.active, hasSelection: msg.hasSelection });
              break;
            case "wec/event/stale":
              await setState(tabId, { stale: true });
              break;
            case "wec/event/error":
              await setState(tabId, { error: msg.message });
              break;
          }
        })();
        return false;
      }

      if (!isBackgroundRequest(msg)) return false;
      const run = async (): Promise<Response> => {
        switch (msg.type) {
          case "wec/start":
            return start(msg.tabId);
          case "wec/stop":
            return stop(msg.tabId);
          case "wec/toggle":
            return (await isActive(msg.tabId)) ? stop(msg.tabId) : start(msg.tabId);
          case "wec/get-state":
            return { ok: true, data: undefined };
          case "wec/page-info":
            return (await askPage(msg.tabId, { type: "wec/content/page-info" })) as Response;
          case "wec/audit":
            return (await askPage(msg.tabId, { type: "wec/content/audit" })) as Response;
          case "wec/locate":
            return (await askPage(msg.tabId, { type: "wec/content/locate", selector: msg.selector, inspect: msg.inspect, settings: await getSettings() })) as Response;
          case "wec/float":
            return float(msg.tabId, msg.action);
          case "wec/dock":
            await sendToTab(msg.tabId, { type: "wec/content/unfloat" }).catch(() => {});
            return { ok: true };
        }
      };
      run().then(reply, (e) => reply({ ok: false, error: String(e) }));
      return true;
    });

    // Keyboard shortcut (grants activeTab).
    chrome.commands.onCommand.addListener((command, tab) => {
      if (command !== "toggle-inspector" || tab?.id === undefined) return;
      void (async () => {
        const tabId = tab.id!;
        if (await isActive(tabId)) await stop(tabId);
        else await start(tabId);
      })();
    });

    // Navigation removes the content script; reflect that in state.
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "loading") void setState(tabId, { active: false, stale: false });
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      void chrome.storage.session.remove([metaKey(tabId), storageKeys.state(tabId)]);
      void deleteCapture(tabId).catch(() => {});
    });

    // Toolbar click opens the side panel directly. Opening it here (instead of
    // openPanelOnActionClick) keeps the click an extension invocation, so
    // activeTab is granted for the tab and the panel can inject the inspector.
    chrome.action.onClicked.addListener((tab) => {
      if (tab.id === undefined) return;
      void chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
      // Docking: a floating panel on this tab is replaced by the side panel.
      void sendToTab(tab.id, { type: "wec/content/unfloat" }).catch(() => {});
    });

    chrome.runtime.onInstalled.addListener(() => {
      void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
    });
  },
});
