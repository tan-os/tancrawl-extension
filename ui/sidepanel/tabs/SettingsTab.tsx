import type { CaptureSettings, InteractionState } from "../../../lib/shared/types";
import { DEFAULT_SETTINGS } from "../../../lib/shared/types";

export function SettingsTab({ settings, onChange }: { settings: CaptureSettings; onChange: (s: CaptureSettings) => void }) {
  const set = <K extends keyof CaptureSettings>(k: K, v: CaptureSettings[K]) => onChange({ ...settings, [k]: v });
  const toggleState = (s: InteractionState) =>
    set("interactionStates", settings.interactionStates.includes(s) ? settings.interactionStates.filter((x) => x !== s) : [...settings.interactionStates, s]);
  return (
    <div>
      <p className="muted">Settings apply to the next capture (use “Refresh capture” to re-apply). Captures have no size limits; very large pages can take a while.</p>
      <h2>HTML</h2>
      <label className="check">
        Mode
        <select value={settings.htmlMode} onChange={(e) => set("htmlMode", e.target.value as CaptureSettings["htmlMode"])}>
          <option value="minimal">Minimal snippet (element + descendants)</option>
          <option value="contextual">Contextual snippet (with ancestors)</option>
        </select>
      </label>
      {settings.htmlMode === "contextual" && (
        <label className="check">
          Ancestor levels
          <input type="number" min={1} max={10} value={settings.contextLevels} onChange={(e) => set("contextLevels", Math.max(1, Math.min(10, Number(e.target.value))))} />
        </label>
      )}
      <label className="check"><input type="checkbox" checked={settings.captureShadowDom} onChange={(e) => set("captureShadowDom", e.target.checked)} /> Capture open shadow DOM</label>
      <label className="check"><input type="checkbox" checked={settings.includeFormValues} onChange={(e) => set("includeFormValues", e.target.checked)} /> Include typed form values (passwords are never included)</label>
      <h2>CSS</h2>
      <label className="check"><input type="checkbox" checked={settings.includeAllComputed} onChange={(e) => set("includeAllComputed", e.target.checked)} /> Include all computed properties (advanced, verbose)</label>
      <h3>Capture interaction states (from stylesheet rules)</h3>
      {(["hover", "focus", "active"] as InteractionState[]).map((s) => (
        <label className="check" key={s}><input type="checkbox" checked={settings.interactionStates.includes(s)} onChange={() => toggleState(s)} /> :{s}</label>
      ))}
      <h2>Inspector</h2>
      <label className="check"><input type="checkbox" checked={settings.showFloatingToolbar} onChange={(e) => set("showFloatingToolbar", e.target.checked)} /> Show floating toolbar on the page</label>
      <button onClick={() => onChange(DEFAULT_SETTINGS)}>Reset to defaults</button>
      <h2>Permissions</h2>
      <p className="muted">
        activeTab + scripting inject the inspector only into the tab you open the extension on; storage keeps settings, the last capture, Lighthouse scores and your PageSpeed API key on this computer;
        downloads saves ZIP exports, assets and reports; sidePanel shows this panel; clipboardWrite supports copy actions.
      </p>
    </div>
  );
}
