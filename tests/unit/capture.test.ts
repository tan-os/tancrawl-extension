import { describe, expect, it } from "vitest";
import { captureElement } from "../../lib/content/capture";
import { isCapture } from "../../lib/shared/messages";
import { mount, settings } from "./helpers";

describe("captureElement (integration)", () => {
  it("captures a component end to end", () => {
    mount(
      `<main><article class="card" id="card"><img src="/img/p.png" alt="Product"><h2 class="title">Hello</h2>
        <button aria-expanded="false" aria-controls="more" onclick="toggle()">More</button><div id="more" hidden>Details</div>
        <script>window.secret = 1</script></article></main>`,
      `.card { display: grid; gap: 8px; color: rgb(29, 29, 31); } .title { font-weight: 600; } .card button:hover { color: rgb(0, 102, 204); }`,
    );
    const el = document.getElementById("card")!;
    const c = captureElement(el, settings(), document.body);
    expect(isCapture(c)).toBe(true);
    expect(c.element).toMatchObject({ tagName: "article", id: "card", selector: "#card", selectorMatchCount: 1 });
    expect(c.element.html).toContain(c.rootClass);
    expect(c.element.html).not.toContain("secret");
    expect(c.element.html).not.toContain("onclick");
    expect(c.styles.computedCss).toContain("NOT the site's original stylesheet");
    expect(c.styles.computedCss).toContain(`.${c.rootClass} {`);
    expect(c.styles.sourceRules.map((r) => r.selector)).toEqual(expect.arrayContaining([".card", ".title", ".card button:hover"]));
    expect(c.styles.interactionCss).toContain(":hover");
    expect(c.assets.some((a) => a.url.endsWith("/img/p.png"))).toBe(true);
    expect(c.behavior.map((b) => b.kind)).toEqual(expect.arrayContaining(["inline-handler", "button", "disclosure"]));
    expect(c.scripts.some((s) => s.inline && s.insideCapture)).toBe(true);
    expect(JSON.stringify(c.scripts)).not.toContain("window.secret");
    expect(c.limitations.join(" ")).toMatch(/Event listeners/);
    // Overlay-owned helper iframe must be cleaned up.
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
  });
});
