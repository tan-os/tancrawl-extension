// On-demand inspector content script. Not declared in the manifest:
// the background injects it with chrome.scripting.executeScript (activeTab).
import { defineContentScript } from "wxt/utils/define-content-script";
import { installInspector } from "../lib/content/inspector";

export default defineContentScript({
  registration: "runtime",
  main() {
    installInspector();
  },
});
