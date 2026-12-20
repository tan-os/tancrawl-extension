import { describe, expect, it, vi } from "vitest";
import { isBackgroundRequest, isContentEvent, isContentRequest } from "../../lib/shared/messages";
import { DEFAULT_SETTINGS } from "../../lib/shared/types";
import { fakeCapture } from "./helpers";

vi.stubGlobal("chrome", { runtime: { getURL: (p: string) => `chrome-extension://abcdef/${p}` } });

describe("message validation", () => {
  it("accepts well-formed messages", () => {
    expect(isBackgroundRequest({ type: "wec/start", tabId: 3 })).toBe(true);
    expect(isContentRequest({ type: "wec/content/start", settings: DEFAULT_SETTINGS })).toBe(true);
    expect(isContentRequest({ type: "wec/content/fetch-asset", url: "https://x.test/a.png", maxBytes: 10 })).toBe(true);
    expect(isContentEvent({ type: "wec/event/capture", capture: fakeCapture() })).toBe(true);
    expect(isBackgroundRequest({ type: "wec/page-info", tabId: 3 })).toBe(true);
    expect(isBackgroundRequest({ type: "wec/float", tabId: 3, action: "clone" })).toBe(true);
    expect(isContentRequest({ type: "wec/content/page-info" })).toBe(true);
  });
  it("only frames the extension's own panel page", () => {
    expect(isContentRequest({ type: "wec/content/float", src: chrome.runtime.getURL("sidepanel.html?tabId=1") })).toBe(true);
    expect(isContentRequest({ type: "wec/content/float", src: "https://evil.test/sidepanel.html" })).toBe(false);
    expect(isBackgroundRequest({ type: "wec/float", tabId: 3, action: "evil" })).toBe(false);
  });
  it("rejects malformed or unknown messages", () => {
    expect(isBackgroundRequest({ type: "wec/start", tabId: "3" })).toBe(false);
    expect(isBackgroundRequest({ type: "evil", tabId: 1 })).toBe(false);
    expect(isContentRequest({ type: "wec/content/start", settings: { htmlMode: "x" } })).toBe(false);
    expect(isContentRequest({ type: "wec/content/fetch-asset", url: 5, maxBytes: 1 })).toBe(false);
    expect(isContentEvent({ type: "wec/event/capture", capture: { id: 1 } })).toBe(false);
    expect(isContentEvent(null)).toBe(false);
  });
});
