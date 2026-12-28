// A second, untouched copy of the page in a same-origin frame, used to record
// its animations from the very start without disturbing the user's own page.

export interface Stage {
  doc: Document;
  close(): void;
}

/**
 * Open the current URL in a frame the size of the window. Resolves as soon as
 * the document exists, or null when the page does not allow being framed.
 */
export async function openStage(mount: Node & ParentNode, timeoutMs = 10_000): Promise<Stage | null> {
  if (!/^https?:$/.test(location.protocol)) return null;
  const frame = document.createElement("iframe");
  // No allow-top-navigation: a page that dislikes frames cannot replace the user's tab.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // On screen (under the panel): browsers do not animate frames that are out of view.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;border:0;background:#fff;pointer-events:none;`;
  frame.src = location.href;
  mount.appendChild(frame);
  const close = () => frame.remove();
  const until = performance.now() + timeoutMs;
  while (performance.now() < until) {
    await new Promise((r) => setTimeout(r, 4));
    let doc: Document | null;
    try {
      doc = frame.contentDocument;
    } catch {
      doc = null;
    }
    if (!doc) break; // an error page, or a redirect to another origin
    if (doc.URL !== "about:blank" && doc.documentElement) return { doc, close };
  }
  close();
  return null;
}

/** Is the stage showing the same page (not a login, error or consent screen)? */
export function sameContent(stage: Document, live: Document): boolean {
  const count = (d: Document) => d.body?.querySelectorAll("*").length ?? 0;
  const text = (d: Document) => (d.body?.textContent ?? "").length;
  const close = (a: number, b: number) => a >= b * 0.6 && b >= a * 0.4;
  return close(count(stage), count(live)) && close(text(stage), text(live));
}
