// Official Lighthouse runs through Google's PageSpeed Insights API, the user's
// API key, and a local score history. Nothing is sent until the user asks.
import { parseLighthouse, type LighthouseReport, type Strategy } from "./lighthouse";

const ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const KEY = "pagespeed:apiKey";
const HISTORY = "lighthouse:history";
const TIMEOUT_MS = 150_000;

export const CATEGORIES = [
  { id: "performance", title: "Performance" },
  { id: "accessibility", title: "Accessibility" },
  { id: "best-practices", title: "Best Practices" },
  { id: "seo", title: "SEO" },
  { id: "agentic-browsing", title: "Agentic Browsing" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];

/** Address to test: no credentials or #fragment, and no ?query unless asked for. */
export function testableUrl(raw: string, keepQuery = false): string {
  const u = new URL(raw);
  u.username = u.password = u.hash = "";
  if (!keepQuery) u.search = "";
  return u.href;
}

/** Why Google cannot reach this page, or null when it is worth trying. */
export function unreachableReason(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "Open a website first.";
  }
  if (!/^https?:$/.test(u.protocol)) return "Only web pages (http or https) can be tested.";
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const local =
    !h.includes(".") && !h.includes(":") ||
    /(^|\.)(localhost|local|test|internal|lan|home\.arpa)$/.test(h) ||
    /^(0|10|127)\.\d|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^(::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/.test(h);
  return local ? "Google can't reach local or private addresses. Use the on-page audit, or import a report from Chrome's developer tools." : null;
}

export async function loadApiKey(): Promise<string> {
  const v = (await chrome.storage.local.get(KEY))[KEY];
  return typeof v === "string" ? v : "";
}

export async function saveApiKey(key: string): Promise<void> {
  if (key) await chrome.storage.local.set({ [KEY]: key });
  else await chrome.storage.local.remove(KEY);
}

function apiError(status: number, body: unknown): string {
  const err = (body as { error?: { message?: string; details?: { reason?: string }[] } } | null)?.error;
  const reason = err?.details?.find((d) => d.reason)?.reason;
  if (reason === "API_KEY_INVALID") return "Google didn't accept this API key. Check that it was copied in full.";
  if (reason === "SERVICE_DISABLED") return "The PageSpeed Insights API isn't turned on for this key's Google Cloud project. Turn it on, wait a few minutes and try again.";
  if (reason === "API_KEY_SERVICE_BLOCKED" || reason === "API_KEY_HTTP_REFERRER_BLOCKED") return "This API key's restrictions block PageSpeed Insights. Allow that API in the key's settings.";
  if (status === 429) return "The API key has reached Google's request limit. Wait a while and try again.";
  return `Google couldn't test this page: ${err?.message?.slice(0, 300) ?? `HTTP ${status}`}`;
}

export async function runPageSpeed(
  o: { url: string; strategy: Strategy; categories: CategoryId[]; apiKey: string; signal?: AbortSignal },
): Promise<{ report: LighthouseReport; raw: unknown }> {
  const query = new URLSearchParams({ url: o.url, strategy: o.strategy, locale: "en" });
  for (const c of o.categories) query.append("category", c);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let res: Response;
  let raw: unknown;
  try {
    // The key goes in a header so it never appears in a URL or log.
    res = await fetch(`${ENDPOINT}?${query}`, {
      headers: { "X-Goog-Api-Key": o.apiKey },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
    });
    raw = await res.json().catch(() => null);
  } catch (e) {
    if (o.signal?.aborted) throw new Error("Cancelled.", { cause: e });
    throw new Error(timeout.aborted ? "Google took too long to test this page. Try again." : "Couldn't reach Google. Check your connection and try again.", { cause: e });
  }
  if (!res.ok) throw new Error(apiError(res.status, raw));
  return { report: { ...parseLighthouse(raw), strategy: o.strategy }, raw };
}

// ---------------------------------------------------------------------------
// Score history (kept in this browser only)
// ---------------------------------------------------------------------------

export interface HistoryEntry {
  url: string;
  at: string;
  strategy?: Strategy;
  scores: Record<string, number>;
}

const MAX_PER_PAGE = 20;
const MAX_TOTAL = 200;
const samePage = (a: Pick<HistoryEntry, "url" | "strategy">, b: Pick<HistoryEntry, "url" | "strategy">) => a.url === b.url && a.strategy === b.strategy;

/** Add a report, newest first, dropping duplicates and the oldest runs. */
export function addToHistory(list: HistoryEntry[], r: LighthouseReport): HistoryEntry[] {
  const scores = Object.fromEntries(r.categories.flatMap((c) => (c.score === null ? [] : [[c.id, Math.round(c.score * 100)]])));
  let url: string;
  try {
    url = testableUrl(r.url);
  } catch {
    return list;
  }
  if (!Object.keys(scores).length) return list;
  const entry: HistoryEntry = { url, at: r.at, strategy: r.strategy, scores };
  const rest = list.filter((h) => !(samePage(h, entry) && h.at === entry.at));
  let kept = 0;
  return [entry, ...rest]
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((h) => !samePage(h, entry) || ++kept <= MAX_PER_PAGE)
    .slice(0, MAX_TOTAL);
}

/** Earlier runs of the same page and device, newest first. */
export function earlierRuns(list: HistoryEntry[], r: LighthouseReport): HistoryEntry[] {
  try {
    const key = { url: testableUrl(r.url), strategy: r.strategy };
    return list.filter((h) => samePage(h, key) && h.at < r.at);
  } catch {
    return [];
  }
}

export async function loadHistory(): Promise<HistoryEntry[]> {
  const v = (await chrome.storage.local.get(HISTORY))[HISTORY];
  return Array.isArray(v) ? (v as HistoryEntry[]) : [];
}

export async function saveHistory(list: HistoryEntry[]): Promise<void> {
  if (list.length) await chrome.storage.local.set({ [HISTORY]: list });
  else await chrome.storage.local.remove(HISTORY);
}
