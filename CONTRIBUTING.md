# Contributing to Web Element Capture

Thanks for helping. This guide covers how to set up the project, how work flows through branches, the commit convention, and what a change must pass before it is merged.

## Ground rules

This extension does **element capture and reconstruction** of pages a user is authorized to copy. Contributions must keep it that way:

- Never bypass authentication, paywalls, origin restrictions (CORS), DRM, anti-bot controls or other access controls. No proxy services or workarounds to evade them.
- Never run page code: no `eval()`, `new Function()`, or injecting page scripts. ESLint enforces `no-eval`, `no-new-func` and `no-implied-eval`.
- Never put cookies, authorization headers, local/session storage or credentials into an export.
- Keep permissions minimal. The shipped manifest must not request `<all_urls>` or host permissions. Only the E2E test build adds them.
- Treat everything read from a page as untrusted: render it as text, or through `<img>` and sandboxed iframes, never as HTML in extension pages.

## Setup

Requirements: Node.js 22+, pnpm (version in `package.json` → `packageManager`), and a Chromium-based browser 116+.

```bash
git clone https://github.com/tan-os/tancrawl-extension.git
cd tancrawl-extension
pnpm install     # installs deps, runs `wxt prepare`, installs the husky git hooks
pnpm dev         # opens a browser with the extension loaded and hot reload
```

See [README.md → Load the extension in development mode](README.md#load-the-extension-in-development-mode) for loading it into your own browser or using another Chromium browser.

## Project layout

| Path | What lives there |
| --- | --- |
| `entrypoints/` | WXT entrypoints: background service worker, on-demand inspector content script, side panel page |
| `lib/content/` | Code that runs in the inspected page: overlay, floating panel, selection, capture, page overview |
| `lib/shared/` | Types, message schemas and validation, sanitization, export (ZIP), code formats, storage |
| `ui/` | React components for the panel and its tabs |
| `assets/` | Shared CSS and the icon source (`icon.svg`) |
| `tests/unit/` | Vitest + jsdom unit tests |
| `tests/e2e/` | Playwright tests that load the unpacked extension (local fixtures + apple.com) |

Messages between contexts are typed in `lib/shared/messages.ts` and validated on receipt. Add new message types there, with a validator and a unit test.

## Branches

- `master`: released code only. Every release is a tag (`vX.Y.Z`) on `master`.
- `develop`: integration branch. All work starts here.
- Feature branches: branch off `develop`, named `<type>/<short-description>`. Examples: `feat/asset-zip-download`, `fix/floating-panel-resize`, `docs/contributing`.

Workflow:

```bash
git switch develop && git pull
git switch -c feat/my-change
# … commit …
git push -u origin feat/my-change
# open a pull request into develop
```

Releases are merged from `develop` into `master` and tagged (see [Releasing](#releasing)).

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org) and are checked by [commitlint](https://commitlint.js.org) (`@commitlint/config-conventional`) in a [husky](https://typicode.github.io/husky/) `commit-msg` hook. A commit with a non-conforming message is rejected.

```
<type>(<optional scope>): <subject>

<optional body>

<optional footer(s)>
```

- **type**: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`
- **scope** (optional): the area touched, e.g. `assets`, `styles`, `clone`, `floating`, `inspector`, `export`, `deps`
- **subject**: imperative, lower case, no trailing period, header at most 100 characters
- Breaking changes: add `!` after the type/scope (`feat!: …`) and a `BREAKING CHANGE:` footer

Examples:

```
feat(assets): download every asset of the current filter as a ZIP
fix(floating): keep the title bar inside the viewport after resizing
docs: explain loading the extension in Edge
chore(deps): update wxt to 0.22
```

Check a message without committing:

```bash
echo "feat(assets): add search" | pnpm exec commitlint
```

## Git hooks

Installed automatically by `pnpm install` (through the `prepare` script):

| Hook | Runs |
| --- | --- |
| `pre-commit` | `pnpm lint`, `pnpm typecheck`, `pnpm test` |
| `commit-msg` | `commitlint` on the message |

Fix the reported problem rather than skipping hooks. `--no-verify` is for emergencies only, and the change still has to pass CI checks in review.

## Before opening a pull request

```bash
pnpm lint
pnpm typecheck
pnpm test          # unit tests
pnpm build
pnpm test:e2e      # Playwright, loads the built extension (needs network for the apple.com tests)
```

In the pull request:

- Target `develop`.
- Describe what changed and why. Link the issue if there is one.
- Add or update tests: unit tests for logic in `lib/`, E2E tests for user-visible flows.
- Include a screenshot or recording for UI changes (`tests/e2e/visual.spec.ts` writes some to `test-output/screens/`).
- Update `README.md` when behavior, permissions or commands change, and add an entry under **Unreleased** in `CHANGELOG.md`.

## Code style

- TypeScript in WXT's strict configuration (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Don't loosen it. Handle `undefined` explicitly.
- Explicit imports (WXT auto-imports are turned off).
- React function components and hooks. Follow the `react-hooks` lint rules: no synchronous `setState` inside effects.
- Keep content-script UI inside closed shadow roots on hosts marked `data-wec-owned`, so captures and hit-testing skip them.
- Never write to the inspected page's storage. Use `chrome.storage`.

## Releasing

Maintainers only:

1. On `develop`, move the **Unreleased** notes in `CHANGELOG.md` under a new version heading and bump `version` in `package.json`.
2. Commit: `chore(release): vX.Y.Z`.
3. Merge `develop` into `master`, tag `vX.Y.Z`, and push the branch and the tag.
4. Run `pnpm zip` and create a GitHub release for the tag, with the changelog section as notes and the zip attached.

Versions follow [Semantic Versioning](https://semver.org).

## Reporting bugs and security issues

Open a GitHub issue with the browser and version, the page (if public), what you did, what you expected, and what happened. Don't put security-sensitive details in public issues. Contact the maintainers privately first.
