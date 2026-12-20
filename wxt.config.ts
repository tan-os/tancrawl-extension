import { defineConfig } from "wxt";

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // Code lives in lib/ and ui/ with explicit imports.
  imports: false,
  manifest: {
    name: "Web Element Capture",
    description: "Inspect webpage elements and export reusable HTML, CSS, assets and animation data.",
    minimum_chrome_version: "116",
    // Minimal set; see README "Permissions". No host_permissions / <all_urls>.
    permissions: ["activeTab", "scripting", "storage", "downloads", "sidePanel", "clipboardWrite"],
    // No popup: clicking the toolbar icon opens the side panel (see background.ts).
    action: { default_title: "Web Element Capture" },
    // The floating panel frames the extension's own panel page inside the
    // inspected tab. This exposes only that page; it grants no host access.
    web_accessible_resources: [{ resources: ["sidepanel.html"], matches: ["<all_urls>"] }],
    commands: {
      "toggle-inspector": {
        suggested_key: { default: "Alt+Shift+I" },
        description: "Toggle element inspection",
      },
    },
  },
});
