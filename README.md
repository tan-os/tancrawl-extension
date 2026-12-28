# Web Element Capture

A Chromium (Manifest V3) extension built with [WXT](https://wxt.dev) and React. You can inspect elements on a page, select one and export a reusable reconstruction of it: sanitized HTML, scoped CSS, assets, animation data and script references. You can also download a whole page from the Clone tab.

This tool does **element capture and reconstruction**. It does not clone source code. It rebuilds the rendered DOM and computed styles, and it never runs page code.

> Use this tool only on pages and content you are authorized to inspect, copy or reuse. It does not bypass authentication, paywalls, origin restrictions, DRM, anti-bot controls or other access controls.

## Load the extension in development mode

### Prerequisites

- Node.js 22 or newer
- [pnpm](https://pnpm.io) (the version pinned in `package.json` → `packageManager`)
- A Chromium-based browser, version 116 or newer: Chrome, Edge, Brave, Arc, Helium…

```bash
git clone https://github.com/tan-os/tancrawl-extension.git
cd tancrawl-extension
pnpm install         # also runs `wxt prepare` and installs the git hooks
```

### Option A: let WXT open a browser (recommended)

```bash
pnpm dev             # Chrome
pnpm dev:edge        # Edge
```

WXT builds to `.output/chrome-mv3-dev` and opens a separate browser window, using a fresh profile, with the extension already installed. Code changes rebuild and reload the extension automatically. If you close the window, type `o` and press Enter in the terminal to reopen it. Press Ctrl+C to stop. This follows the [WXT installation guide](https://wxt.dev/guide/installation.html).

To use a different Chromium browser, create a `web-ext.config.ts` in the project root. It is git-ignored, so each contributor keeps their own. For example, for Helium on macOS:

```ts
import { defineWebExtConfig } from "wxt";

export default defineWebExtConfig({
  binaries: { chrome: "/Applications/Helium.app/Contents/MacOS/Helium" },
  // Optional: keep a persistent dev profile between runs.
  chromiumArgs: ["--user-data-dir=./.wxt/browser-data"],
});
```

See [WXT browser startup](https://wxt.dev/guide/essentials/config/browser-startup.html) for more options.

### Option B: load it into your own browser profile

1. Build the extension:
   ```bash
   pnpm build         # production build → .output/chrome-mv3
   ```
   To keep hot reload instead, leave `pnpm dev` running and use `.output/chrome-mv3-dev` in step 4. The dev build only works while the dev server is running.
2. Open the extensions page: `chrome://extensions`, `edge://extensions` or `brave://extensions`. In Helium and other Chromium browsers, use the same `chrome://extensions` address.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and choose the `.output/chrome-mv3` folder.
5. Pin **Web Element Capture** from the puzzle-piece menu in the toolbar.

After changing code, run `pnpm build` again and click the reload icon on the extension's card. A released build works the same way: unzip the file from [Releases](https://github.com/tan-os/tancrawl-extension/releases) and load that folder.

Don't load `.output/chrome-mv3-e2e`. It is a test-only build that requests access to every site.

### Using it

Click the extension's toolbar icon to open the side panel, then **Start Inspecting** (or press **Alt+Shift+I** on a page). Hover to see the info card and click an element to capture it. The button next to Settings pops the panel out into a floating window that you can drag.

### Firefox

Firefox is not supported. The WXT guide's `dev:firefox`, `build:firefox` and `zip:firefox` scripts are left out on purpose: WXT builds Firefox as Manifest V2, and Firefox has no `chrome.sidePanel` API, which the extension relies on.

### Other commands

```bash
pnpm zip             # packaged zip for the store → .output/
pnpm icons           # re-render public/icon/*.png from assets/icon.svg
```

## Layout

| Path | Purpose |
| --- | --- |
| `entrypoints/background.ts` | Service worker: opens the side panel on toolbar click, injects the inspector, pops the panel out to float, stores captures, commands |
| `entrypoints/inspector.content.ts` | Runtime-registered content script (`content-scripts/inspector.js`), injected only on demand |
| `entrypoints/sidepanel/` | HTML and React mount point (used by the side panel and the floating panel) |
| `lib/content/` | Hover overlay, floating panel, selection, page overview (assets/colors/type/metadata), DOM/style/asset/animation capture, on-page audit |
| `lib/shared/` | Message types, sanitization, export (ZIP/clipboard), code formats, IndexedDB capture store, Lighthouse reports and PageSpeed client |
| `ui/` | Panel React components (Inspect, Clone, Styles, Assets, Lighthouse, Settings) |
| `assets/ui.css` | Shared UI styles (light theme) |

## Features

- Clicking the toolbar icon opens the side panel directly (there is no popup).
- The panel can pop out into a floating window over the page (title bar to drag, corner grip to resize, collapse/close buttons) and dock back to the side panel. The floating window overlays the page instead of narrowing it.
- A hover card shows the element's tag, font, weight, size, line height, letter spacing, colour, background, z-index, margin, padding and gap.
- The side panel Inspect view has:
  - an element chip, breadcrumb, sandboxed preview, and Layout / Typography / Fill / Motion / Interactive States / Properties sections
  - code tabs for CSS, Tailwind, SCSS, JSX, HTML, HTML+CSS and DESIGN.md
- Parent/child navigation, copy element (HTML + CSS) to the clipboard, element screenshot and ZIP export.
- Clone tab: downloads the full page in one click and can scroll first to load lazy content. From the side panel it first pops out to the floating window so the page is captured at its full width.
- Cloned pages keep their script-driven animation (GSAP, Framer Motion inline styles, scroll listeners and similar). The page is opened again in a sandboxed frame and its effects on the DOM are recorded: the opening animation, everything tied to scrolling (pins, scrubs, reveals, class changes), one cycle of continuously moving carousels, and frames of canvases that change while scrolling. The clone replays them with a generated player, `animation/motion.js`. The page's own JavaScript is never copied. Recording usually takes under a minute, and up to a few minutes on heavily animated pages; untick "Scroll through the page first" to skip it.
- The panel has five tabs: Inspect, Clone, Styles, Assets and Lighthouse (plus Settings), shown as icons at the bottom. The selected element is downloaded as a ZIP from the element header.
- Assets tab: every image, SVG (including inline `<svg>`), icon, font, video and audio file on the page, from the DOM, computed CSS, readable stylesheets, `<head>` tags and the network log. Grouped into sections by type, three cards per row. Hovering a card swaps its name for download, open-in-new-tab and copy-URL icons. Each section, and the whole page, has a "Download all". A search box filters by name or URL.
- Styles tab:
  - Colors: a five-column swatch grid, most used first; hover a swatch to copy its hex. **Export palette** downloads every color as CSS variables, SCSS, JSON, Tailwind colors or a plain hex list.
  - Typography: each font family with its weights, plus a download button for the family's font files (from readable `@font-face` rules, else matched by file name; system fonts are labelled). The type scale is a compact list; click a row to copy its CSS. Check a font's license before reusing it.
  - Page metadata: compact title, description, URL, language, viewport, theme color, favicon and counts, with Open Graph/Twitter tags collapsed.
  - The selected element's CSS is below.
- Lighthouse tab:
  - **This page** audits the open page locally, including localhost and logged-in pages: Core Web Vitals and other timings, page weight, and checks for performance, accessibility, best practices and SEO. It shows checks passed, not Lighthouse scores. It also asks the site itself, without cookies, for the page's headers, `robots.txt` and sitemap.
  - **Official Lighthouse** runs Lighthouse on Google's servers through the PageSpeed Insights API: mobile or desktop, category choice, scores, metrics, real-visitor (CrUX) data, filmstrip and the last 20 runs per page. It needs your own free [API key](https://developers.google.com/speed/docs/insights/v5/get-started#APIKey). A Lighthouse report saved as JSON from Chrome's developer tools can be imported instead.
  - Every reported element can be shown on the page or opened in the Inspect tab. Copy an AI fix prompt for one issue or all of them, or export as HTML, JSON, Markdown or CSV.
- No capture size limits: very large pages can take a while to capture and export.
- Exports are sanitized:
  - inline handlers, `<script>`, `javascript:` URLs, cookies, auth headers and web storage are never included
  - the page's JavaScript is never exported (recorded animation is data plus a generated player)
- Captures are stored in the extension's IndexedDB, keyed by tab.

## Permissions

`activeTab`, `scripting`, `storage`, `downloads`, `sidePanel`, `clipboardWrite`. The shipped build does **not** request `<all_urls>` or any host permissions.

`sidepanel.html` is listed in `web_accessible_resources` so the floating window can show it inside the inspected tab. That makes this one page loadable by websites (they could detect that the extension is installed), but it grants no access to any site.

### What the Lighthouse tab sends

Nothing is sent to Google until you click **Run Lighthouse**. That sends the address shown above the button, without its `#fragment` or, unless you tick the box, its `?query`, along with your API key in a request header. The key and score history are kept in `chrome.storage.local` and are never included in exports or prompts.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Commits follow [Conventional Commits](https://www.conventionalcommits.org), checked by commitlint in a husky `commit-msg` hook.

## Tests

```bash
pnpm lint
pnpm typecheck
pnpm test            # Vitest + jsdom unit tests (tests/unit)
pnpm test:e2e        # builds, then runs Playwright against the unpacked extension
```

`pnpm test:e2e` runs `scripts/make-e2e-manifest.mjs`, which copies the build to `.output/chrome-mv3-e2e` and adds `<all_urls>` host access. This is **test-only**: automation cannot perform the toolbar click that grants `activeTab`. The E2E suite includes a live clone of apple.com sections and the full page. Its output goes to `test-output/` and is git-ignored. That content is Apple's copyrighted material, kept only as a local test artifact.

## Limitations

- Cross-origin stylesheets without CORS cannot be read through CSSOM. The export relies on computed styles and reports the stylesheets it could not read.
- Closed shadow roots, canvas/WebGL drawing state, cross-origin iframes and DRM media cannot be captured.
- The on-page audit can't measure unused code, console errors or simulated slow networks, and it counts what has loaded so far. Browser cache and the side panel's width affect its results. Use an official run for comparable scores.
- Reactions to clicks and the pointer that need the page's scripts (menus, accordions, custom cursors) are not reproduced in clones.
- Pinned scenes, scroll-scrubbed positions and canvases belong to the window size they were recorded in. In another size a clone that has them shows itself at the recorded size, scaled to fit. To get the mobile layout, clone the page in a mobile-sized window.
- Pages that refuse to be framed (`X-Frame-Options`, `frame-ancestors`), or that show something else in a frame, are cloned without script-driven animation. The recording loads the page once more, so it counts as another visit.
- Sliders that pause between slides (such as a 7-second autoplay) stay on the slide they started on.
- Canvas content is replayed as still frames along the scroll range, so video drawn into a canvas does not play.
