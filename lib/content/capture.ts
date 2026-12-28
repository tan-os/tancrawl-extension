// Orchestrates a full element capture from the individual extractors.
import type { CaptureSettings, ElementCapture } from "../shared/types";
import { CaptureError, buildSelector, captureDom, describeElement, serialize, type NodePair } from "./dom-capture";
import {
  DefaultStyles,
  collectCustomProperties,
  collectPageCss,
  collectSourceRules,
  createClassRegistry,
  generateComputedCss,
  generateInteractionCss,
  renderSourceCss,
  selectFontFaces,
  selectKeyframes,
  tailwindSuggestions,
  unlockPageScroll,
} from "./style-capture";
import { discoverAssets } from "./asset-capture";
import { collectScripts, observeBehavior } from "./script-capture";
import { captureAnimations } from "./animation-capture";
import { hasMotion, mapMotionUrls, needsViewport } from "../shared/motion";
import type { MotionRecording } from "./motion-record";
import { URL_ATTRIBUTES, absolutizeCssUrls, absolutizeUrl, byteLength, isEventHandlerAttribute } from "../shared/sanitization";
import type { RemoteSheets } from "./remote-sheets";
import { summarizeStyle } from "./style-summary";

export function randomId(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/** Mark animated elements and put them in the state they have at the top of the page. */
function applyRecording(recording: MotionRecording, pairs: NodePair[], base: string): void {
  for (const { orig, clone } of pairs) {
    const marker = recording.markers.get(orig);
    if (marker) clone.setAttribute("data-wec-m", marker);
    // Redrawn by the player, so it stays a real canvas.
    if (recording.canvases.has(orig)) clone.removeAttribute("data-wec-canvas-snapshot");
    for (const [name, value] of recording.initial.get(orig) ?? []) {
      if (name === "#text") clone.textContent = value;
      else if (value === null) clone.removeAttribute(name);
      else if (name === "class") clone.setAttribute(name, [value, ...Array.from(clone.classList).filter((c) => c.startsWith("wec-"))].join(" "));
      else clone.setAttribute(name, name === "style" ? absolutizeCssUrls(value, base) : URL_ATTRIBUTES.includes(name) ? absolutizeUrl(value, base) : value);
    }
  }
}

/** Attributes of <html> that the site's stylesheets may refer to. */
function rootAttributes(doc: Document): Record<string, string> {
  return Object.fromEntries(
    Array.from(doc.documentElement.attributes)
      .filter((a) => /^(class|lang|dir|style|data-[\w-]+)$/.test(a.name) && !isEventHandlerAttribute(a.name) && !a.name.startsWith("data-wec-"))
      .map((a) => [a.name, a.name === "style" ? absolutizeCssUrls(a.value, doc.baseURI) : a.value]),
  );
}

export function captureElement(selected: Element, settings: CaptureSettings, mount: Node & ParentNode, remoteSheets: RemoteSheets = new Map(), recording?: MotionRecording): ElementCapture {
  const doc = selected.ownerDocument;
  const pageUrl = doc.URL;
  const id = randomId();
  const rootClass = `wec-capture-${id}`;

  const dom = captureDom(selected, settings);
  const { pairs, selectedIndex } = dom;
  const motion = recording && hasMotion(recording.motion) ? recording : undefined;
  if (motion) applyRecording(motion, pairs, pageUrl);
  const ancestors = pairs.slice(0, selectedIndex).map((p) => p.orig);
  const registry = createClassRegistry(pairs, rootClass);
  const indexOf = new Map(pairs.map((p, i) => [p.orig, i]));
  const labelFor = (el: Element) => {
    const i = indexOf.get(el);
    return i === undefined ? describeElement(el) : `.${registry.classFor(i)}`;
  };

  // Source rules first: custom properties and keyframes depend on them.
  const source = collectSourceRules(doc, selected, ancestors, settings.limits.maxRulesScanned, remoteSheets);
  const customProperties = collectCustomProperties(
    selected,
    source.rules.map((r) => r.cssText),
  );

  const defaults = new DefaultStyles(mount);
  let computed;
  try {
    computed = generateComputedCss(pairs, registry, settings, defaults, customProperties);
  } finally {
    defaults.dispose();
  }
  const pageOverflowX = selected === doc.body ? unlockPageScroll(selected, pairs[selectedIndex]!.clone) : undefined;
  const interactionCss = generateInteractionCss(source.rules, pairs, registry, settings.interactionStates);
  const keyframes = selectKeyframes(source.keyframes, computed.usedAnimationNames, source.rules);
  const fontFaces = selectFontFaces(source.fontFaces, computed.usedFontFamilies);

  const anim = captureAnimations(pairs, selected, labelFor, keyframes);
  const { assets, warnings: assetWarnings } = discoverAssets(pairs, fontFaces, source.rules, pageUrl, settings.limits.maxAssets);
  const behavior = [...dom.behavior, ...observeBehavior(pairs)];
  const scripts = collectScripts(doc, dom.scriptsInside, pageUrl);

  const html = serialize(dom.outerClone);
  const htmlBytes = byteLength(html);
  if (htmlBytes > settings.limits.maxHtmlBytes)
    throw new CaptureError(
      `Captured HTML is ${Math.round(htmlBytes / 1024)} KB, above the ${Math.round(settings.limits.maxHtmlBytes / 1024)} KB limit. Select a smaller element.`,
    );

  const rootDecls = computed.declarationsByIndex.get(0) ?? [];
  const { selector, matchCount } = buildSelector(selected);
  const rect = selected.getBoundingClientRect();
  const hierarchy: string[] = [];
  for (let a = selected.parentElement; a && hierarchy.length < 12; a = a.parentElement) hierarchy.unshift(describeElement(a));

  const header = `/* Web Element Capture — generated reconstruction from computed styles of ${describeElement(selected)}.\n   This is NOT the site's original stylesheet. Source: ${pageUrl} */`;
  const limitations = [
    ...dom.limitations,
    ...anim.limitations,
    "Event listeners attached with addEventListener and framework component state cannot be recovered from the rendered page.",
  ];
  if (settings.interactionStates.length)
    limitations.push(
      `Interaction states (${settings.interactionStates.join(", ")}) are derived from accessible stylesheet rules; they were not triggered on the page.`,
    );
  if (source.inaccessible.length)
    limitations.push(`Cross-origin stylesheets could not be inspected: ${source.inaccessible.slice(0, 5).join(", ")}${source.inaccessible.length > 5 ? "…" : ""}`);

  const pageCss = motion ? collectPageCss(doc, remoteSheets) : null;
  if (motion) {
    limitations.push(
      `Script-driven animation was recorded in a ${motion.motion.viewport.width}×${motion.motion.viewport.height} window and is replayed from animation/motion.js.${needsViewport(motion.motion) ? " In a window of another size the page is shown at that size, scaled to fit (scaled.html)." : ""}`,
      "Reactions to the pointer or to clicks that need the page's scripts (menus, sliders, custom cursors) are not recorded.",
    );
    if (motion.motion.canvases.length) limitations.push("Canvases that change while scrolling are replayed from recorded frames.");
  }

  return {
    id,
    rootClass,
    pageUrl,
    pageTitle: doc.title,
    capturedAt: new Date().toISOString(),
    viewport: { width: doc.documentElement.clientWidth, height: doc.documentElement.clientHeight },
    rootFontSize: doc.defaultView?.getComputedStyle(doc.documentElement).fontSize || undefined,
    pageOverflowX,
    motion: motion && mapMotionUrls(motion.motion, (v) => absolutizeCssUrls(v, doc.baseURI)),
    pageAttributes: pageCss ? rootAttributes(doc) : undefined,
    settings,
    element: {
      tagName: selected.tagName.toLowerCase(),
      id: selected.id || undefined,
      classNames: Array.from(selected.classList),
      attributes: Object.fromEntries(
        Array.from(selected.attributes)
          .filter((a) => !/^on/i.test(a.name) && !a.name.startsWith("data-wec-"))
          .map((a) => [a.name, a.value.slice(0, 500)]),
      ),
      selector,
      selectorMatchCount: matchCount,
      hierarchy,
      childCount: selected.childElementCount,
      nodeCount: dom.nodeCount,
      html,
      summary: summarizeStyle(selected),
      rect: { x: Math.round(rect.x), y: Math.round(rect.y + (doc.defaultView?.scrollY ?? 0)), width: Math.round(rect.width), height: Math.round(rect.height) },
    },
    styles: {
      pageCss: pageCss ?? undefined,
      computedCss: [header, ...computed.rules].join("\n\n"),
      sourceCss: renderSourceCss(source.rules),
      sourceRules: source.rules,
      interactionCss,
      customProperties,
      fontFaces,
      inaccessibleStylesheets: source.inaccessible,
      tailwindSuggestions: tailwindSuggestions(rootDecls),
      warnings: [...dom.warnings, ...source.warnings, ...computed.warnings, ...assetWarnings],
    },
    assets,
    scripts,
    behavior,
    animations: anim.animations,
    keyframesCss: [...keyframes.values(), ...anim.generatedKeyframes],
    limitations,
  };
}
