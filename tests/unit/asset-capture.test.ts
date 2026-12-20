import { describe, expect, it } from "vitest";
import { discoverAssets } from "../../lib/content/asset-capture";
import { captureDom } from "../../lib/content/dom-capture";
import { mount, settings } from "./helpers";

describe("discoverAssets", () => {
  it("finds images, srcset, video, poster, inline svg, backgrounds and fonts", () => {
    mount(`<div id="c">
      <img src="/img/a.png" srcset="/img/a.png 1x, /img/a@2x.png 2x">
      <picture><source srcset="/img/b.webp" type="image/webp"><img src="/img/b.jpg"></picture>
      <video src="/v/clip.mp4" poster="/img/poster.jpg"></video>
      <svg viewBox="0 0 10 10"><use href="/icons.svg#x"></use><path d="M0 0"/></svg>
      <div style="background-image: url(/img/bg.png)"></div>
    </div>`);
    const dom = captureDom(document.getElementById("c")!, settings());
    const { assets } = discoverAssets(
      dom.pairs,
      [`@font-face { font-family: X; src: url("${location.origin}/f/x.woff2") format("woff2"), url("${location.origin}/f/x.woff") format("woff"); }`],
      [],
      location.href,
      100,
    );
    const byPath = new Map(assets.map((a) => [a.url.replace(location.origin, ""), a]));
    expect(byPath.get("/img/a.png")?.selected).toBe(true);
    expect(byPath.get("/img/a@2x.png")?.selected).toBe(false);
    expect(byPath.get("/img/b.webp")?.type).toBe("image");
    expect(byPath.get("/v/clip.mp4")?.type).toBe("video");
    expect(byPath.get("/img/poster.jpg")?.source).toContain("poster");
    expect(byPath.get("/icons.svg")?.type).toBe("svg");
    expect(byPath.get("/img/bg.png")?.source).toContain("background-image");
    expect(byPath.get("/f/x.woff2")).toMatchObject({ type: "font", selected: true });
    expect(byPath.get("/f/x.woff")).toMatchObject({ type: "font", selected: false });
    expect(assets.find((a) => a.id === "inline-svg")?.warning).toMatch(/embedded/);
    expect(assets.every((a) => a.sameOrigin || a.id === "inline-svg")).toBe(true);
  });

  it("marks cross-origin assets and respects maxAssets", () => {
    mount(`<div id="c">${Array.from({ length: 5 }, (_, i) => `<img src="https://cdn.other.test/${i}.png">`).join("")}</div>`);
    const dom = captureDom(document.getElementById("c")!, settings());
    const r = discoverAssets(dom.pairs, [], [], location.href, 3);
    expect(r.assets).toHaveLength(3);
    expect(r.assets[0]!.sameOrigin).toBe(false);
    expect(r.warnings[0]).toMatch(/maxAssets/);
  });
});
