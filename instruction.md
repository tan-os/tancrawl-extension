# Browser Element Inspector & Code Exporter — Implementation Instructions

## 1. Project objective

Build a Chromium browser extension (Chrome first; keep the architecture compatible with Edge and other Chromium browsers) that lets a user inspect a webpage, select an element, and export a reusable package containing:

- The selected element's HTML.
- The CSS required to reproduce its appearance, including relevant inherited/computed styles.
- Images, SVGs, fonts, and other assets that the user is permitted to access.
- JavaScript files or scripts that can be identified as relevant, where technically accessible.
- Animation definitions and, where possible, the timing and keyframe information needed to reproduce the selected element's animation.
- A preview and a downloadable ZIP containing the generated files.

The extension should also support copying the selected element and its generated CSS to the clipboard in one action.

**Important product promise:** describe the feature as *element capture and reconstruction*, not guaranteed source-code cloning. A browser cannot reliably recover the original component source, framework state, private module code, server-side logic, or event listeners from an arbitrary live page. The extension must clearly distinguish captured source from generated reconstruction code.

Use this tool only on pages and content the user is authorized to inspect, copy, or reuse. Do not bypass authentication, paywalls, origin restrictions, DRM, anti-bot controls, or other access controls.

---

## 2. Main user experience

### 2.1 Extension entry points

Provide:

1. A toolbar popup with **Start Inspecting**, **Stop Inspecting**, **Export Last Capture**, and **Settings**.
2. A persistent side panel for capture details, style inspection, asset lists, and export settings.
3. A keyboard shortcut to toggle inspection mode.
4. An optional floating inspector toolbar shown on the active webpage while inspection mode is enabled.

### 2.2 Inspect and select

When the user selects **Start Inspecting**:

1. Inject or activate the content script on the current tab.
2. Display a visible crosshair/selection cursor.
3. On pointer movement, highlight the element under the pointer with a clear overlay.
4. Show a compact tooltip containing the element tag, ID, classes, and dimensions.
5. On click, select the element without activating its normal click action or navigating the page.
6. Provide a way to select a parent or child when the target is difficult to reach.
7. Show the selected element in the side panel.

Inspection must not permanently modify the webpage. Keep all overlays in a dedicated extension-owned container and remove them when inspection ends.

### 2.3 Selected-element actions

For the selected element, provide:

- **Copy HTML**
- **Copy HTML + CSS**
- **Copy HTML + CSS + asset references**
- **Download capture as ZIP**
- **Inspect parent**
- **Inspect child**
- **Refresh capture**
- **Clear selection**

The main one-click action should copy a self-contained HTML snippet and generated CSS to the clipboard. If the browser clipboard API is unavailable, show a clear error and provide a selectable text fallback.

### 2.4 Side-panel sections

Organize the panel into these tabs:

- **Element** — tag, attributes, classes, dimensions, hierarchy and HTML.
- **Styles** — computed styles, matched accessible stylesheet rules, inherited styles and generated CSS.
- **Assets** — images, SVGs, background images, fonts and media references.
- **Scripts** — script references and capture limitations.
- **Animations** — transitions, CSS animations, keyframes and detected Web Animations API animations.
- **Export** — file structure, framework-neutral output options and download.

---

## 3. Recommended technical stack

- TypeScript for all extension logic.
- React for the popup and side panel UI.
- Vite for development and production bundling.
- Chrome Extension Manifest V3.
- Chrome `scripting`, `tabs`, `storage`, `downloads`, `sidePanel`, and `clipboardWrite` permissions only where needed.
- A ZIP library such as JSZip for packaging.
- DOM APIs and `getComputedStyle()` for inspection.
- CSSOM for accessible stylesheet rule inspection.
- `chrome.storage.local` for user settings and small capture metadata.
- `chrome.runtime` messaging between UI, service worker and content scripts.

Keep dependencies minimal. Do not request broad permissions without a clear feature need.

### Suggested structure

```text
web-element-capture/
├── manifest.json
├── package.json
├── vite.config.ts
├── src/
│   ├── background/
│   │   └── service-worker.ts
│   ├── content/
│   │   ├── inspector.ts
│   │   ├── overlay.ts
│   │   ├── selection.ts
│   │   ├── dom-capture.ts
│   │   ├── style-capture.ts
│   │   ├── asset-capture.ts
│   │   ├── script-capture.ts
│   │   └── animation-capture.ts
│   ├── popup/
│   │   ├── Popup.tsx
│   │   └── popup.html
│   ├── sidepanel/
│   │   ├── SidePanel.tsx
│   │   ├── tabs/
│   │   └── sidepanel.html
│   ├── shared/
│   │   ├── messages.ts
│   │   ├── types.ts
│   │   ├── sanitization.ts
│   │   └── export-format.ts
│   └── styles/
├── tests/
└── README.md
```

Adapt the structure if the build tool requires different entry points, but preserve separation between browser integration, DOM capture, extraction, UI, and export.

---

## 4. Extension permissions and manifest

Start with the smallest practical permission set. A typical Manifest V3 configuration may need:

- `activeTab` — temporary access after the user invokes the extension.
- `scripting` — inject the inspector into the active tab.
- `storage` — save preferences.
- `downloads` — download ZIP exports.
- `sidePanel` — show the inspection interface.
- `clipboardWrite` — support clipboard export where required.

Use `host_permissions` only if a feature genuinely needs persistent access to specific sites. Prefer user-initiated `activeTab` access. Do not use `<all_urls>` by default.

Example starting point (adjust to the exact APIs and browser versions supported):

```json
{
  "manifest_version": 3,
  "name": "Web Element Capture",
  "version": "0.1.0",
  "description": "Inspect webpage elements and export reusable HTML, CSS and assets.",
  "permissions": [
    "activeTab",
    "scripting",
    "storage",
    "downloads",
    "sidePanel",
    "clipboardWrite"
  ],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "action": {
    "default_popup": "popup.html"
  },
  "side_panel": {
    "default_path": "sidepanel.html"
  },
  "commands": {
    "toggle-inspector": {
      "suggested_key": {
        "default": "Alt+Shift+I"
      },
      "description": "Toggle element inspection"
    }
  }
}
```

Verify manifest keys and permission behavior against the current Chrome Extension documentation before release.

---

## 5. Element selection and overlay

### 5.1 Hit testing

Use `document.elementFromPoint(event.clientX, event.clientY)` to find the element under the pointer. Ignore the extension's own overlay and panel elements.

Use pointer events rather than relying only on mouse events. When the user confirms a selection, prevent the page's click action from firing where possible. Do not interfere with browser chrome or extension UI.

### 5.2 Highlight overlay

Create a fixed-position overlay with a very high stacking order. It should:

- Match the target's `getBoundingClientRect()`.
- Show a translucent fill and visible outline.
- Display width and height.
- Update on pointer movement, scroll, resize and relevant layout changes.
- Use `pointer-events: none` except for controls that belong to the extension.
- Avoid changing the selected page element's styles.

Use `ResizeObserver` and `MutationObserver` carefully and disconnect them when inspection stops. Throttle high-frequency updates with `requestAnimationFrame`.

### 5.3 Selection hierarchy

Record a stable selector path where practical:

- ID selector if unique.
- Tag plus classes.
- Parent-child `:nth-of-type()` path as a fallback.

Do not assume a selector is globally unique. Validate it in the current document and report when it may match multiple elements.

---

## 6. HTML capture

Capture the selected element with `cloneNode(true)` and serialize the clone. Before export:

- Remove extension-owned overlays and controls.
- Remove transient inspector attributes.
- Preserve meaningful attributes such as `alt`, `aria-*`, `data-*`, `role`, `href`, `src`, `srcset`, and form attributes.
- Make relative asset URLs absolute when they are accessible and safe to reference.
- Preserve SVG markup, including inline SVG.
- Record the page URL and capture timestamp in metadata.
- Avoid copying sensitive form values by default. Mask password fields and offer an explicit opt-in for other form values.
- Never include cookies, authorization headers, local storage, session storage or page credentials in the export.

Support two HTML modes:

1. **Minimal snippet** — selected element and descendants.
2. **Contextual snippet** — selected element plus required ancestor context, configurable by the user.

Warn that pseudo-elements (`::before` and `::after`), shadow DOM, canvas pixels, and iframe contents may need separate handling.

### Shadow DOM and iframe behavior

- For open shadow roots, offer optional capture of the host and accessible shadow content.
- Closed shadow roots cannot be inspected through normal page JavaScript; explain this limitation.
- Cross-origin iframe contents are restricted by browser security. Do not attempt to bypass those restrictions. Allow the user to inspect the iframe separately if the browser grants access.

---

## 7. CSS capture and reconstruction

CSS extraction is a core feature and must be implemented in layers.

### 7.1 Computed styles

Use `getComputedStyle(element)` to collect the final computed values. Prioritize properties that affect visual reproduction, including:

- Display, position, inset, z-index and overflow.
- Width, height, min/max dimensions and box sizing.
- Margin, padding and gap.
- Flexbox and grid properties.
- Typography, line height, text alignment and text decoration.
- Color, background, gradients and opacity.
- Border, radius, outline and shadow.
- Transform, filter and backdrop filter.
- Object fit and object position.
- Visibility and cursor.
- Transition and animation properties.

Do not blindly export every computed property. Generate a readable, deduplicated CSS rule and provide an **Include all computed properties** advanced option.

### 7.2 Stylesheet rules

Inspect `document.styleSheets` and accessible `cssRules`. For each applicable rule:

- Identify selectors that match the selected element or relevant descendants.
- Preserve media-query context.
- Preserve keyframes and font-face declarations when accessible and relevant.
- Keep rule order where possible.
- Record source stylesheet URL and rule selector for traceability.

Some stylesheets are cross-origin and may throw a `SecurityError` when reading `cssRules`. Catch the error, skip inaccessible rules, and show a notice. Do not use proxy services or other workarounds to evade origin restrictions.

### 7.3 Inherited and dependent styles

A selected element can rely on styles from its ancestors and descendants. Capture:

- Relevant inherited typography and text properties.
- Custom properties (`--tokens`) used by the selected element and its descendants where discoverable.
- Relevant ancestor layout properties.
- Styles for descendants that materially affect the captured component.

Offer two CSS outputs:

- **Computed CSS** — best-effort visual snapshot.
- **Source CSS** — accessible matching rules copied with their original context where possible.

Do not claim that computed CSS is the original stylesheet. It is a reconstruction of the browser's resolved appearance.

### 7.4 Generated CSS

Generate a unique root class such as `.wec-capture-<id>` and scope generated declarations beneath it. Avoid changing global page styles when the snippet is pasted into another project.

Provide optional output formats:

- Plain CSS (default).
- SCSS (only if conversion is reliable).
- Tailwind utility suggestions (best effort; do not claim exact equivalence).

Do not require Tailwind in the exported package.

---

## 8. JavaScript capture: realistic scope

JavaScript is the most important technical limitation to communicate accurately.

A live webpage does not expose a reliable list of all event listeners or the original source of framework components. Browser extensions cannot generally reconstruct the original React/Vue/Angular component, bundler modules, server-side code, closures, or application state from a rendered element.

Implement JavaScript capture as three clearly labelled categories:

### 8.1 Identifiable script references

Collect script elements and accessible metadata:

- `src` URL.
- `type`, `async`, `defer`, `nomodule` and integrity metadata where present.
- Whether the script is inline or external.
- Whether the URL is same-origin or cross-origin.

Do not automatically download every script on the page. The user should explicitly choose which accessible script references to include. Do not capture secrets or private application data.

### 8.2 Observable behavior

Record behavior that can be observed without pretending to recover its original implementation:

- Relevant HTML attributes such as `onclick` should be reported, but do not execute them.
- Links, buttons, form controls and their attributes.
- Detected animation objects and CSS interaction states.
- Optional user-recorded interaction notes, such as “button opens a menu”.

Avoid monkey-patching global event APIs or instrumenting the page by default. If an advanced event-observation mode is later added, make it opt-in, temporary, transparent, and limited to user-authorized inspection.

### 8.3 Generated JavaScript scaffold

Optionally generate a small, clearly labelled `component.js` that recreates simple behavior based on the DOM structure and user-selected options. Examples include:

- Toggle a menu.
- Expand/collapse a panel.
- Switch tabs.
- Dismiss a notice.
- Open or close a modal.

This is **generated reconstruction code**, not recovered source code. Never label it as the website's original JavaScript.

If behavior cannot be inferred, export a TODO comment rather than inventing functionality.

---

## 9. Animation capture

Animation support should be a first-class feature.

### 9.1 CSS animation and transition inspection

Capture computed values for:

- `animation-name`
- `animation-duration`
- `animation-delay`
- `animation-iteration-count`
- `animation-direction`
- `animation-fill-mode`
- `animation-timing-function`
- `transition-property`
- `transition-duration`
- `transition-delay`
- `transition-timing-function`

Where stylesheet access is permitted, extract relevant `@keyframes` rules and their declarations. Preserve associated media queries.

### 9.2 Web Animations API

Use `element.getAnimations({ subtree: true })` where supported. For each detected animation, record:

- Timing options from `effect.getTiming()`.
- Current time and playback state.
- Keyframes from `effect.getKeyframes()` where available.
- Target element relationship.

Export keyframes as generated CSS or a JavaScript animation definition where practical. Clearly mark runtime values that may change during playback.

### 9.3 Hover, focus and active states

Offer a **Capture interaction state** option. The user can select a state such as normal, hover, focus or active. Capture only states the extension can safely and reliably trigger or observe.

Do not trigger destructive actions, form submissions, purchases or navigation while trying to discover interaction states.

### 9.4 Animation limitations

Some animations are driven by JavaScript, canvas, video, WebGL, or application state and cannot be faithfully reconstructed from CSS. Mark these as unsupported or partially captured rather than silently omitting the limitation.

---

## 10. Asset capture

Discover assets referenced by the selected element and its descendants:

- `img[src]`, `srcset` and `<picture>` sources.
- Inline SVG.
- CSS `background-image` URLs.
- Accessible font-face URLs.
- Video and audio references.
- Poster images and relevant icons.

For every asset, show its type, source URL, accessibility status and whether it is included in the export.

Download only assets the user explicitly selects or enables through export settings. Respect same-origin and browser permission rules. Do not bypass access controls. Handle failed, blocked, oversized and unsupported assets gracefully.

For downloaded assets:

- Use safe filenames.
- Preserve file extensions and MIME types.
- Avoid filename collisions.
- Rewrite references in exported HTML and CSS to relative paths.
- Include an `assets/` directory in the ZIP.

For cross-origin assets, the browser may display an image while preventing the extension from reading its bytes. In that case, retain the URL reference and mark the asset as not downloaded.

---

## 11. Export package

The default ZIP should have a predictable structure:

```text
element-capture/
├── index.html
├── styles.css
├── component.js
├── README.md
├── capture-metadata.json
├── assets/
│   ├── image-1.webp
│   ├── icon.svg
│   └── font-1.woff2
└── animation/
    └── keyframes.css
```

Files should be omitted when there is no meaningful content. For example, do not create an empty `component.js` just to fill the structure.

### File responsibilities

- `index.html` — captured element markup and minimal required wrapper.
- `styles.css` — scoped generated CSS and accessible source rules, clearly separated by comments.
- `component.js` — optional generated behavior scaffold, never represented as original source.
- `animation/keyframes.css` — extracted accessible keyframes and animation helpers.
- `assets/` — selected downloadable resources.
- `capture-metadata.json` — source page, capture time, selected element descriptor, export options and known limitations.
- `README.md` — instructions for opening and integrating the capture.

The ZIP should work as a standalone local demo when the captured content does not depend on unavailable APIs, authentication, remote data or external runtime services. If dependencies remain, list them in the README.

### Copy-to-clipboard format

The combined clipboard action should produce:

```html
<!-- Captured element -->
<div class="wec-capture-example">
  ...
</div>
```

```css
.wec-capture-example {
  /* generated declarations */
}
```

If JavaScript is available, append it under a clearly labelled JavaScript section. Do not put non-HTML content inside the HTML snippet.

---

## 12. Data model

Create typed interfaces similar to:

```ts
export interface ElementCapture {
  id: string;
  pageUrl: string;
  capturedAt: string;
  element: {
    tagName: string;
    id?: string;
    classNames: string[];
    selector: string;
    html: string;
    rect: {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  };
  styles: {
    computedCss: string;
    sourceCss: string[];
    customProperties: Record<string, string>;
    warnings: string[];
  };
  assets: CapturedAsset[];
  scripts: ScriptReference[];
  animations: CapturedAnimation[];
  limitations: string[];
}

export interface CapturedAsset {
  url: string;
  type: "image" | "svg" | "font" | "video" | "audio" | "other";
  downloaded: boolean;
  localPath?: string;
  warning?: string;
}

export interface ScriptReference {
  url?: string;
  inline: boolean;
  type?: string;
  async?: boolean;
  defer?: boolean;
  accessible: boolean;
  note?: string;
}

export interface CapturedAnimation {
  source: "css" | "web-animations-api" | "unknown";
  name?: string;
  duration?: number;
  delay?: number;
  iterations?: number | "infinite";
  keyframes?: unknown[];
  cssText?: string;
  warning?: string;
}
```

Validate data before passing it between extension contexts. Avoid sending huge DOM trees or asset binaries through runtime messages; use bounded payloads and chunking where necessary.

---

## 13. Security, privacy and reliability

Treat inspected pages as untrusted input.

- Never execute captured page scripts in the extension context.
- Never use `eval()` or `new Function()` to run captured content.
- Sanitize exported HTML and clearly identify scripts that were not included.
- Do not copy passwords, tokens, cookies, authentication headers or browser storage.
- Do not expose extension APIs to the page.
- Keep content-script and extension UI message schemas explicit and validated.
- Use safe text rendering in React; do not render captured HTML directly as trusted UI.
- Protect against oversized pages, deeply nested DOM, huge stylesheets and very large assets.
- Set configurable limits for HTML size, asset count and download size.
- Handle restricted pages such as browser internal pages and extension stores with a clear explanation.
- Make it clear when cross-origin stylesheets, frames or assets could not be inspected.

---

## 14. Performance requirements

- Inspect only the selected element and relevant descendants by default.
- Do not continuously scan the entire DOM.
- Debounce mutation-driven refreshes.
- Use `requestAnimationFrame` for overlay positioning.
- Disconnect observers when inspection stops.
- Limit asset downloads and process them sequentially or with a small concurrency pool.
- Keep the UI responsive during ZIP generation and show progress.
- Allow cancellation of a long-running export.

---

## 15. Testing requirements

Test on locally created sample pages first, then on a variety of sites where inspection is authorized.

### Functional tests

1. Start and stop inspection.
2. Hover and highlight nested elements.
3. Select an element without activating its click behavior.
4. Inspect parent and child elements.
5. Copy HTML only.
6. Copy HTML and CSS together.
7. Export a ZIP and verify its directory structure.
8. Confirm local image and SVG assets are downloaded and paths rewritten.
9. Confirm inaccessible cross-origin assets are reported.
10. Capture CSS transitions and accessible keyframes.
11. Detect Web Animations API animations.
12. Confirm generated JavaScript is labelled as reconstruction code.
13. Confirm export works when no JavaScript is needed.
14. Confirm the extension handles a page with no accessible stylesheet rules.
15. Confirm inspection overlays are removed after stopping or navigating.

### Compatibility tests

Test current stable Chrome and Edge. Test responsive layouts, single-page applications, pages with shadow DOM, pages with iframes, and pages with dynamically inserted content.

### Acceptance criteria

The first production-ready release is complete when:

- A user can select any ordinarily accessible element on a supported page.
- The selected HTML is copied accurately, with extension UI removed.
- Generated CSS reproduces the element's appearance reasonably well in a clean test page.
- The ZIP contains valid, organized files and selected assets.
- Animation data is captured when accessible.
- JavaScript limitations are explained honestly.
- No captured page code is executed by the extension.
- The extension remains responsive and cleans up its observers and overlays.

---

## 16. Implementation phases

Build incrementally. Do not attempt every advanced feature in the first milestone.

### Phase 1 — Extension foundation

- Set up TypeScript, React, Vite and Manifest V3.
- Implement popup, service worker and side panel.
- Add start/stop inspection messaging.
- Implement element hover highlight and click selection.

**Deliverable:** a working element picker.

### Phase 2 — HTML and CSS capture

- Capture selected element HTML.
- Collect computed styles.
- Extract accessible matching CSS rules.
- Generate scoped CSS.
- Implement copy HTML and copy HTML + CSS.

**Deliverable:** a useful one-click element copier.

### Phase 3 — Assets and ZIP export

- Discover relevant assets.
- Add asset selection and download.
- Rewrite local asset paths.
- Generate the ZIP, README and metadata.

**Deliverable:** downloadable HTML/CSS project.

### Phase 4 — Animation capture

- Capture CSS animation and transition properties.
- Extract accessible keyframes.
- Inspect Web Animations API effects.
- Export animation files.

**Deliverable:** animation-aware element capture.

### Phase 5 — JavaScript assistance

- List script references and accessible metadata.
- Add interaction notes.
- Add optional generated behavior scaffolds for simple patterns.
- Clearly distinguish generated code from original source.

**Deliverable:** transparent JavaScript assistance without false claims of source recovery.

### Phase 6 — Hardening and release

- Add automated tests.
- Improve performance and error reporting.
- Test browser restrictions and edge cases.
- Review permissions and privacy.
- Prepare store listing, screenshots and documentation.

**Deliverable:** a stable extension ready for controlled beta release.

---

## 17. Engineering rules for the coding agent

When implementing this specification:

1. First inspect the existing repository and identify its framework, package manager, build scripts and current extension setup.
2. Do not overwrite an existing working project structure without explaining why.
3. Implement one phase at a time and keep the extension runnable after each phase.
4. Use TypeScript types for all messages and capture data.
5. Keep DOM inspection in content scripts; keep extension UI and privileged browser operations in their proper extension contexts.
6. Never assume all stylesheet rules, scripts, frames or assets are readable.
7. Handle browser API errors explicitly.
8. Do not invent recovered JavaScript or claim generated code is the original.
9. Add tests for each extraction feature.
10. Update the README with installation, development, build, loading-unpacked and known limitations.
11. Before finishing, run linting, type checking, tests and a production build. Report the actual results and any remaining failures.
12. Keep permissions minimal and document why each permission is required.

## 18. Official technical references

Use current documentation as the source of truth because extension APIs and permission behavior can change:

- Chrome Extensions overview: https://developer.chrome.com/docs/extensions/
- Manifest V3: https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3
- Content scripts: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
- Scripting API: https://developer.chrome.com/docs/extensions/reference/api/scripting
- Side Panel API: https://developer.chrome.com/docs/extensions/reference/api/sidePanel
- Downloads API: https://developer.chrome.com/docs/extensions/reference/api/downloads
- CSSOM: https://developer.mozilla.org/en-US/docs/Web/API/CSS_Object_Model
- `getComputedStyle()`: https://developer.mozilla.org/en-US/docs/Web/API/Window/getComputedStyle
- Web Animations API: https://developer.mozilla.org/en-US/docs/Web/API/Web_Animations_API

---

## Final product principle

The extension should make it very easy to **inspect → select → copy → export → reuse** a webpage element.

Prioritize accurate HTML, useful scoped CSS, asset collection, and animation capture. Treat JavaScript as a best-effort reference and reconstruction feature, because the original behavior of arbitrary websites is not generally recoverable from the rendered page.
