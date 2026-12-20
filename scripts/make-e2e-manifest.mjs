// Creates .output/chrome-mv3-e2e/: a copy of the WXT build whose manifest adds
// <all_urls> host access.
// TEST-ONLY: browser automation cannot grant activeTab (it needs a real user
// gesture on the toolbar), so E2E runs use explicit host permissions instead.
// The shipped extension (.output/chrome-mv3) never requests <all_urls>.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, ".output/chrome-mv3-e2e");
rmSync(out, { recursive: true, force: true });
cpSync(resolve(root, ".output/chrome-mv3"), out, { recursive: true });
const manifestPath = resolve(out, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.name += " (E2E test build)";
manifest.host_permissions = ["<all_urls>"];
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(".output/chrome-mv3-e2e ready");
