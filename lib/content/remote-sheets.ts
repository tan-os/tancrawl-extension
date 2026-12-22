// Stylesheets the page may display but whose rules CSSOM refuses to expose
// (cross-origin <link> without `crossorigin`, e.g. Google Fonts). When their
// server explicitly allows cross-origin reads, a normal CORS request returns
// the same text. Servers that do not allow it stay unread: CORS is never bypassed.

export type RemoteSheets = Map<string, CSSStyleSheet>;

const TIMEOUT_MS = 8000;

/** URLs of applied stylesheets whose rules cannot be read directly. */
export function blockedSheetUrls(doc: Document): string[] {
  const urls = new Set<string>();
  const visit = (sheet: CSSStyleSheet, fallback?: string) => {
    if (sheet.disabled) return;
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        // @import rules come first; anything else ends the import block.
        if (!("styleSheet" in rule)) {
          if ("selectorText" in rule) break;
          continue;
        }
        const imported = (rule as CSSImportRule).styleSheet;
        if (imported) visit(imported, new URL((rule as CSSImportRule).href, sheet.href ?? doc.baseURI).href);
      }
    } catch {
      const url = sheet.href ?? fallback;
      if (url && /^https?:/i.test(url)) urls.add(url);
    }
  };
  for (const sheet of Array.from(doc.styleSheets)) visit(sheet);
  return [...urls];
}

/** Fetch the blocked stylesheets that permit it, adding them to `into`. */
export async function loadRemoteSheets(doc: Document, into: RemoteSheets): Promise<void> {
  await Promise.all(
    blockedSheetUrls(doc)
      .filter((url) => !into.has(url))
      .map(async (url) => {
        try {
          const res = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache", signal: AbortSignal.timeout(TIMEOUT_MS) });
          if (!res.ok) return;
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(await res.text());
          into.set(url, sheet);
        } catch {
          // Not readable cross-origin: reported as inaccessible by the capture.
        }
      }),
  );
}

/** Does an @font-face `unicode-range` cover any character of `text`? */
export function rangeCoversText(range: string, text: string): boolean {
  const ranges = [...range.matchAll(/U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)].map((m) => [
    parseInt(m[1]!.replace(/\?/g, "0"), 16),
    parseInt(m[2] ?? m[1]!.replace(/\?/g, "F"), 16),
  ] as const);
  if (!ranges.length) return true;
  for (const ch of new Set(text)) {
    const c = ch.codePointAt(0)!;
    if (ranges.some(([lo, hi]) => c >= lo && c <= hi)) return true;
  }
  return false;
}
