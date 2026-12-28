// Pure export formatting: clipboard text and ZIP file contents.
import type { CapturedAsset, ElementCapture, ExportOptions, ScriptReference } from "./types";
import { escapeComment, escapeHtml, extractCssUrls } from "./sanitization";
import { generateScaledHtml, hasMotion, mapMotionUrls, needsViewport } from "./motion";
import { generateComponentJs, generateMotionScript, generateViewportScript, generateWebAnimationsJs } from "./scaffold";

export const EXPORT_ROOT = "element-capture";
export type ClipboardMode = "html" | "html-css" | "html-css-assets";

function describe(capture: ElementCapture): string {
  const e = capture.element;
  return `<${e.tagName}${e.id ? `#${e.id}` : ""}${e.classNames.length ? `.${e.classNames.slice(0, 2).join(".")}` : ""}>`;
}

/** CSS for the combined clipboard/export: generated + interaction (+ keyframes). */
export function generatedCss(capture: ElementCapture, includeAnimations = true): string {
  const parts = [capture.styles.computedCss];
  if (capture.styles.interactionCss)
    parts.push(`/* Interaction states (mapped from accessible stylesheet rules) */\n${capture.styles.interactionCss}`);
  if (includeAnimations && capture.keyframesCss.length) parts.push(`/* Keyframes */\n${capture.keyframesCss.join("\n\n")}`);
  return parts.join("\n\n");
}

/**
 * Self-contained, paste-ready snippet. CSS goes in a <style> element and
 * generated JS (if any) in a clearly labelled <script> element; nothing that
 * is not HTML is placed inside the captured markup.
 */
export function buildClipboardText(capture: ElementCapture, mode: ClipboardMode, interactionNotes = ""): string {
  const head = `<!-- Captured element ${escapeComment(describe(capture))} from ${escapeComment(capture.pageUrl)} -->`;
  if (mode === "html") return `${head}\n${capture.element.html}\n`;
  let out = `${head}\n${capture.element.html}\n\n<style>\n${generatedCss(capture)}\n</style>\n`;
  const js = generateComponentJs(capture, interactionNotes);
  if (js) out += `\n<!-- JavaScript: generated reconstruction code, not the site's original source -->\n<script>\n${js}</script>\n`;
  if (mode === "html-css-assets") {
    const refs = capture.assets.filter((a) => !a.url.startsWith("inline:"));
    out += `\n<!-- Asset references (${refs.length}):\n${refs.map((a) => `  [${a.type}] ${escapeComment(a.url)}`).join("\n")}\n-->\n`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// URL rewriting
// ---------------------------------------------------------------------------

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replace absolute asset URLs with local paths. A URL only matches when it is
 * followed by a delimiter, so "a.png" never rewrites part of "a.png?v=2".
 */
export function rewriteUrls(text: string, map: Map<string, string>, prefix = ""): string {
  const entries = [...map.entries()].sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [url, local] of entries) {
    for (const variant of new Set([url, url.replace(/&/g, "&amp;")])) {
      const re = new RegExp(`${escapeRegExp(variant)}(?=["'\\s),]|&quot;|$)`, "g");
      out = out.replace(re, () => (local.startsWith("data:") ? local : `${prefix}${local}`));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// ZIP contents
// ---------------------------------------------------------------------------

export interface DownloadedFile {
  url: string;
  localPath: string;
  data: Uint8Array;
  mimeType: string;
}

export interface ExportBuild {
  files: Record<string, string | Uint8Array>;
  assets: CapturedAsset[];
}

function indexHtml(capture: ElementCapture, html: string, hasKeyframes: boolean, hasJs: boolean, hasAnimJs: boolean, hasMotionJs: boolean, hasViewportJs: boolean): string {
  const attributes = Object.entries(capture.pageAttributes ?? { lang: "en" })
    .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
    .join("");
  return `<!DOCTYPE html>
<html${attributes}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Element capture — ${escapeHtml(capture.pageTitle || capture.pageUrl)}</title>
  <!-- Captured with Web Element Capture from ${escapeHtml(capture.pageUrl)} at ${escapeHtml(capture.capturedAt)} -->
${hasViewportJs ? '  <script src="animation/viewport.js"></script>\n' : ""}  <style>body { margin: 0; }</style>
  <link rel="stylesheet" href="styles.css">${hasKeyframes ? '\n  <link rel="stylesheet" href="animation/keyframes.css">' : ""}
</head>
<body>
${html}
${hasJs ? '<script src="component.js"></script>\n' : ""}${hasAnimJs ? '<script src="animation/web-animations.js"></script>\n' : ""}${hasMotionJs ? '<script src="animation/motion.js"></script>\n' : ""}</body>
</html>
`;
}

function readme(capture: ElementCapture, assets: CapturedAsset[], files: string[], scripts: ScriptReference[], options: ExportOptions): string {
  const missing = assets.filter((a) => !a.downloaded && !a.url.startsWith("inline:") && options.selectedAssetIds.includes(a.id));
  const remote = assets.filter((a) => !a.downloaded && !a.url.startsWith("inline:"));
  const lines = [
    `# Element capture`,
    ``,
    `Captured from <${capture.pageUrl}> on ${capture.capturedAt}.`,
    `Selected element: \`${capture.element.selector}\` (${describe(capture)}, ${capture.element.rect.width}×${capture.element.rect.height}px).`,
    ``,
    `> This package is an **element capture and reconstruction**, not a copy of the site's original source code.`,
    `> Only reuse content you are authorized to copy.`,
    ``,
    `## Open it`,
    ``,
    `Open \`index.html\` in a browser. No build step is required.`,
    ``,
    `## Integrate it`,
    ``,
    `1. Copy the markup from \`index.html\` (the element with class \`${capture.rootClass}\`).`,
    `2. Include \`styles.css\`. Generated rules are scoped under \`.${capture.rootClass}\` so they do not leak into your page.`,
    `3. Copy the \`assets/\` folder next to the stylesheet (paths are relative).`,
    ``,
    `## Files`,
    ``,
    ...files.map((f) => `- \`${f}\``),
    ``,
    `## What is captured vs. generated`,
    ``,
    `- **Captured**: the element's HTML (sanitized: scripts and inline event handlers removed), accessible stylesheet rules ("Source CSS" section of \`styles.css\`), accessible \`@keyframes\`/\`@font-face\` rules, and downloaded assets.`,
    `- **Generated**: the "Computed CSS" section of \`styles.css\` (reconstructed from the browser's computed styles)${files.includes("component.js") ? ", `component.js` (behavior scaffold — NOT the site's JavaScript)" : ""}${files.includes("animation/web-animations.js") ? ", `animation/web-animations.js` (replay of runtime animation values)" : ""}${files.includes("animation/motion.js") ? ", `animation/motion.js` (recorded effects of the page's animations and a player for them — NOT the site's JavaScript)" : ""}.`,
    ``,
  ];
  if (remote.length || scripts.length) {
    lines.push(`## Remaining external dependencies`, ``);
    if (remote.length) {
      lines.push(`These assets are still referenced by absolute URL (not downloaded${missing.length ? ", blocked, or not selected" : " or not selected"}):`, ``);
      remote.slice(0, 100).forEach((a) => lines.push(`- [${a.type}] ${a.url}${a.warning ? ` — ${a.warning}` : ""}`));
      if (remote.length > 100) lines.push(`- …and ${remote.length - 100} more (see capture-metadata.json)`);
      lines.push(``);
    }
    const ext = scripts.filter((s) => !s.inline);
    if (ext.length) {
      lines.push(`The original page loaded ${ext.length} external script(s); none are wired into this demo. See \`capture-metadata.json\`.`, ``);
    }
  }
  lines.push(`## Known limitations`, ``, ...capture.limitations.map((l) => `- ${l}`), ...capture.styles.warnings.map((w) => `- ${w}`), ``);
  return lines.join("\n");
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function dataUrlBytes(url: string): Uint8Array {
  return Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}

/** Assemble every file of the export package (paths relative to the ZIP root folder). */
export function buildExportFiles(
  capture: ElementCapture,
  options: ExportOptions,
  downloads: DownloadedFile[],
  scriptDownloads: DownloadedFile[] = [],
  failures: Map<string, string> = new Map(),
): ExportBuild {
  const map = new Map(downloads.map((d) => [d.url, d.localPath]));
  // Browsers refuse mask images loaded from file://, so a clone opened from
  // disk needs them embedded.
  const styled = [capture.element.html.replace(/&quot;/g, '"').replace(/&amp;/g, "&"), capture.styles.computedCss, ...capture.styles.sourceCss, ...(capture.styles.pageCss ?? [])].join("\n");
  const masks = new Set([...styled.matchAll(/mask(?:-image)?\s*:[^;}]*/g)].flatMap((m) => extractCssUrls(m[0])));
  for (const d of downloads) if (masks.has(d.url) && d.data.byteLength < 200_000) map.set(d.url, `data:${d.mimeType};base64,${toBase64(d.data)}`);
  const assets = capture.assets.map((a) => {
    const d = downloads.find((x) => x.url === a.url);
    const selected = options.selectedAssetIds.includes(a.id);
    return {
      ...a,
      selected,
      downloaded: !!d,
      localPath: d?.localPath,
      mimeType: d?.mimeType ?? a.mimeType,
      size: d?.data.byteLength ?? a.size,
      warning: failures.get(a.url) ?? a.warning,
    };
  });

  const files: Record<string, string | Uint8Array> = {};
  const html = rewriteUrls(capture.element.html, map);

  const css: string[] = [];
  if (capture.styles.fontFaces.length)
    css.push(`/* ===== @font-face (accessible source rules) ===== */\n${capture.styles.fontFaces.join("\n\n")}`);
  // Recorded animation drives the site's own classes, variables and attributes,
  // so its complete rules are used instead of a frozen computed snapshot.
  const pageCss = options.includeAnimations ? capture.styles.pageCss : undefined;
  if (pageCss) css.push(`/* ===== Page stylesheets (accessible source rules, complete) ===== */\n${pageCss.join("\n\n")}`);
  else if (options.includeSourceCss && capture.styles.sourceCss.length)
    css.push(
      `/* ===== Source CSS =====\n   Accessible stylesheet rules that matched the captured element, copied with their\n   original selectors and at-rule context. */\n${capture.styles.sourceCss.join("\n\n")}`,
    );
  if (!pageCss && capture.rootFontSize && capture.rootFontSize !== "16px")
    css.push(`/* ===== Page base font size (rem units resolve against it) ===== */\nhtml { font-size: ${capture.rootFontSize}; }`);
  if (capture.pageOverflowX)
    css.push(`/* ===== Page scrolling (a copied site rule must not lock it) ===== */\nhtml:root:root { overflow: ${capture.pageOverflowX} auto !important; height: auto !important; max-height: none !important; }`);
  if (options.includeComputedCss && !pageCss)
    css.push(`/* ===== Computed CSS (generated reconstruction) ===== */\n${capture.styles.computedCss}`);
  if (capture.styles.interactionCss && !pageCss)
    css.push(`/* ===== Interaction states (mapped from accessible rules) ===== */\n${capture.styles.interactionCss}`);
  files["styles.css"] = rewriteUrls(css.join("\n\n"), map) + "\n";

  const hasKeyframes = options.includeAnimations && !pageCss && capture.keyframesCss.length > 0;
  if (hasKeyframes)
    files["animation/keyframes.css"] =
      `/* Keyframes extracted from accessible stylesheets, plus generated keyframes for\n   Web Animations API animations (marked as generated). */\n\n${rewriteUrls(capture.keyframesCss.join("\n\n"), map, "../")}\n`;

  const animJs = options.includeAnimations ? generateWebAnimationsJs(capture) : null;
  if (animJs) files["animation/web-animations.js"] = animJs;
  const motionJs = options.includeAnimations && hasMotion(capture.motion) ? generateMotionScript(capture, mapMotionUrls(capture.motion, (v) => rewriteUrls(v, map))) : null;
  if (motionJs) {
    files["animation/motion.js"] = motionJs;
    if (needsViewport(capture.motion!)) {
      files["animation/viewport.js"] = generateViewportScript(capture, capture.motion!);
      files["scaled.html"] = generateScaledHtml(capture.motion!, escapeHtml(capture.pageTitle || capture.pageUrl));
    }
    for (const [name, url] of Object.entries(capture.motion!.frames)) files[`animation/frames/${name}`] = dataUrlBytes(url);
  }

  const js = options.includeComponentJs ? generateComponentJs(capture, options.interactionNotes) : null;
  if (js) files["component.js"] = js;

  for (const d of downloads) files[d.localPath] = d.data;
  for (const s of scriptDownloads) {
    const header = `/* Original script fetched for reference from ${escapeComment(s.url)}.\n   Unmodified; not loaded by index.html. Rights belong to its owner. */\n`;
    files[s.localPath] = header + new TextDecoder().decode(s.data);
  }

  files["index.html"] = indexHtml(capture, html, hasKeyframes, !!js, !!animJs, !!motionJs, "animation/viewport.js" in files);

  const metadata = {
    tool: "Web Element Capture",
    version: "0.1.0",
    pageUrl: capture.pageUrl,
    pageTitle: capture.pageTitle,
    capturedAt: capture.capturedAt,
    rootClass: capture.rootClass,
    element: {
      tagName: capture.element.tagName,
      id: capture.element.id,
      classNames: capture.element.classNames,
      selector: capture.element.selector,
      selectorMatchCount: capture.element.selectorMatchCount,
      hierarchy: capture.element.hierarchy,
      rect: capture.element.rect,
      nodeCount: capture.element.nodeCount,
    },
    captureSettings: capture.settings,
    exportOptions: { ...options, interactionNotes: options.interactionNotes ? "(included in README/component.js)" : "" },
    assets,
    scripts: capture.scripts,
    scriptReferenceCopies: scriptDownloads.map((s) => ({ url: s.url, localPath: s.localPath })),
    behavior: capture.behavior,
    animations: capture.animations,
    customProperties: capture.styles.customProperties,
    inaccessibleStylesheets: capture.styles.inaccessibleStylesheets,
    warnings: capture.styles.warnings,
    limitations: capture.limitations,
  };
  files["capture-metadata.json"] = JSON.stringify(metadata, null, 2);
  const names = Object.keys(files);
  const assetCount = names.filter((f) => f.startsWith("assets/")).length;
  const listed = ["README.md", ...names.filter((f) => !f.startsWith("assets/") && !f.startsWith("scripts/") && !f.startsWith("animation/frames/"))].sort();
  if (assetCount) listed.push(`assets/ (${assetCount} file${assetCount === 1 ? "" : "s"})`);
  if (scriptDownloads.length) listed.push(`scripts/reference/ (${scriptDownloads.length} original script reference copies)`);
  files["README.md"] = readme(capture, assets, listed, capture.scripts, options);
  return { files, assets };
}
