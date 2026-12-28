# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.0.8] - 2026-12-28

### Added

- **Animations in clones:** page clones now keep animation driven by the site's scripts: opening animations, pinned and scroll-scrubbed scenes, reveals, continuously moving carousels, script-started videos and canvases that change while scrolling. The effects are recorded and replayed by a generated player; the site's JavaScript is still never copied. Cloning takes longer: usually under a minute, up to a few minutes on heavily animated pages. Untick "Scroll through the page first" to skip it. In a window of another size, such a clone is shown at the recorded size, scaled to fit.

### Fixed

- **Masked images:** elements with a mask image no longer disappear when a clone is opened from disk.

## [0.0.7] - 2026-12-28

### Changed

- **Tabs:** Inspect, Clone, Styles, Assets and Lighthouse are now icons in a bar at the bottom of the panel. Hover an icon to see its name.

## [0.0.6] - 2026-12-22

### Added

- **Lighthouse tab, this page:** audits the open page without leaving the browser, including local and logged-in pages. It measures loading, layout shift and blocking time, and runs more than 50 checks for performance, accessibility, best practices and SEO. It shows how many checks passed, not an official Lighthouse score.
- **Lighthouse tab, official Lighthouse:** runs Google's PageSpeed Insights for mobile or desktop, with scores, metrics, real-visitor data, the loading filmstrip and score history. Needs your own free Google API key. You can also import a Lighthouse report saved as JSON.
- **Working with results:** show a reported element on the page or open it in the Inspect tab, copy an AI prompt that fixes one issue or all of them, and export the report as a web page, JSON, Markdown or CSV.

## [0.0.5] - 2026-12-22

### Fixed

- **Scrolling:** cloned pages can always be scrolled. Pages that turn off scrolling on `<body>` and scroll `<html>` instead, or that were cloned while a popup had locked scrolling, no longer produce a stuck clone.
- **Hover colors:** hover and focus styles meant for scrollbars or input placeholders are no longer applied to every element, in page clones and single-element captures.

## [0.0.4] - 2026-12-22

### Changed

- **Clone file name:** clones download as the page title plus `.tancrawl`, for example `Apple.tancrawl.zip`. Characters not allowed in file names become `-`, and pages without a title use the site's address. Single-element downloads keep their names.

### Fixed

- **Fonts in clones:** fonts from cross-origin stylesheets such as Google Fonts are now included when the server allows cross-origin reads (CORS). Stylesheets that don't allow it are still left unread and reported.
- **Text sizes:** exports keep the page's base font size, so `rem` sizes are no longer too large or too small.
- **Layout:** clones keep the site's own automatic and percentage sizes, so buttons and menus no longer clip or wrap, centred sections stay centred, and full-width sliders fill wider windows.
- **Links:** links the site shows without an underline no longer gain one.
- **Scroll animations:** cloning waits for scroll-triggered animations to finish before capturing.

## [0.0.3] - 2026-12-21

### Added

- **AI prompt:** a new section in the Inspect tab. After you select an element, "Generate AI prompt" builds a prompt that tells an AI coding assistant to rebuild the element exactly as it is on the page, and copies it. The prompt covers page context (viewport, position, placement), content (text, links, asset URLs), anatomy, design tokens, layout, typography, appearance, behaviour, interactive states, accessibility checks (contrast, accessible name, `tabindex`, missing `alt`) and the element's HTML, CSS and Tailwind.
- Captures record the page viewport size.

### Fixed

- **Clone width:** a downloaded clone no longer keeps the width the page had next to the side panel. Cloning waits for the page to widen once the side panel closes, and whole-page clones are fluid: they fill the window they are opened in instead of keeping fixed pixel widths, and centred content stays centred.

## [0.0.2] - 2026-12-20

### Changed

- **Panel tabs:** the side panel now has four tabs: Inspect, Clone, Styles and Assets. The Export and Animations tabs are removed. The selected element is still downloaded as a ZIP from the element header, with animations included.
- **Assets:** grouped into sections (Images, SVG, Icons, Fonts, Video, Audio, Other) and shown as a three-column card grid. Hovering a card replaces its name with download, open-in-new-tab and copy-URL icons. Each section has its own "Download all", and the type filter chips are replaced by the sections.
- **Colors:** shown as a five-column swatch grid, with copy on hover. The usage filters are removed.
- **Typography and page metadata:** redesigned to take much less height. The type scale is a compact, scrollable list, and Open Graph/Twitter tags are collapsed.

### Added

- **Export palette:** downloads every page color as CSS variables, SCSS, JSON, Tailwind colors or a plain hex list.
- **Font downloads:** a download button for each font family in use, using its files from `@font-face` rules or matched loaded font files. System fonts are labelled.

### Removed

- **Behavior notes:** the notes box went away with the Export tab. Exports still never include the page's JavaScript.

## [0.0.1] - 2026-12-20

First release of **Web Element Capture**, a Chromium (Manifest V3) extension for capturing and reconstructing elements of pages you are authorized to copy.

### Added

- **Inspector:** on-demand injection (only after you open the extension on a tab), hover highlight with an info card (element, font, weight, size, line height, letter spacing, color, background, z-index, margin, padding, gap), click to capture, parent/child navigation (↑/↓), breadcrumb, Esc to stop, Alt+Shift+I shortcut.
- **Side panel:** opens directly from the toolbar icon. It has Inspect, Clone, Styles, Assets, Animations, Export and Settings views.
- **Inspect view:** sandboxed live preview, box model, Layout / Typography / Fill / Motion / Interactive States / Properties sections, and code in CSS, Tailwind, SCSS, JSX, HTML, HTML+CSS and DESIGN.md formats.
- **Floating window:** the panel can pop out into a draggable, resizable window over the page and dock back to the side panel.
- **Clone:** one-click full-page download as a ZIP (sanitized HTML, scoped CSS, images, fonts, animations). It can scroll the page first to load lazy content, and it captures at the page's full width (it switches to the floating window so the side panel doesn't narrow the page).
- **Assets:** every image, SVG (including inline SVG), icon, font, video and audio file on the page, with type filters, search, a hover card to download, open or copy each file, and "Download all".
- **Styles:** the page's colors (by usage, copyable, exportable as CSS variables), typography (families, weights and type styles) and metadata (title, description, canonical, theme color, favicon, Open Graph / Twitter tags), plus the selected element's computed, interaction-state and source CSS.
- **Export:** ZIP with `index.html`, `styles.css`, animation files, downloaded assets with rewritten URLs, `capture-metadata.json` and a README. Also copy to clipboard, element screenshot (PNG), and behavior notes as TODOs in a generated, clearly labelled scaffold.
- **Animations:** CSS keyframes, transitions and running Web Animations API animations.
- **No capture size limits.**
- **Safety:** inline handlers, `<script>`, `javascript:` URLs, password values, cookies, auth headers and web storage are never exported. Cross-origin files are fetched only when CORS allows and otherwise keep their original URL. Page code is never executed.
- **Permissions:** `activeTab`, `scripting`, `storage`, `downloads`, `sidePanel` and `clipboardWrite`. No host permissions.
- **Icon:** the Launchpoint logo, pointing left.
- **Tooling:** WXT + React + TypeScript (strict), ESLint, Vitest unit tests, Playwright E2E tests (local fixtures and apple.com), pnpm, husky and commitlint (Conventional Commits).

### Known limitations

- Chromium browsers only. Firefox lacks the side panel API.
- Cross-origin stylesheets without CORS can't be read. Computed styles are used instead, and the unreadable stylesheets are listed.
- Closed shadow roots, canvas/WebGL drawing state, cross-origin iframes and DRM media can't be captured.
- Script-driven behavior isn't reproduced.

[Unreleased]: https://github.com/tan-os/tancrawl-extension/compare/v0.0.2...HEAD
[0.0.2]: https://github.com/tan-os/tancrawl-extension/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/tan-os/tancrawl-extension/releases/tag/v0.0.1
