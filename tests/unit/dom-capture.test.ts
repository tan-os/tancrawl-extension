import { beforeEach, describe, expect, it } from "vitest";
import { CaptureError, OWNED_ATTR, buildSelector, captureDom, serialize } from "../../lib/content/dom-capture";
import { mount, settings } from "./helpers";

describe("buildSelector", () => {
  beforeEach(() =>
    mount(`<div id="app"><ul class="list"><li class="item">a</li><li class="item">b</li></ul><p class="lead">x</p></div><span id="dup"></span>`),
  );
  it("prefers a unique id", () => {
    expect(buildSelector(document.getElementById("app")!)).toEqual({ selector: "#app", matchCount: 1 });
  });
  it("uses tag + classes when unique", () => {
    expect(buildSelector(document.querySelector(".lead")!).selector).toBe("p.lead");
  });
  it("falls back to an nth-of-type path validated against the document", () => {
    const r = buildSelector(document.querySelectorAll(".item")[1]!);
    expect(r.selector).toBe("#app > ul > li:nth-of-type(2)");
    expect(r.matchCount).toBe(1);
    expect(document.querySelector(r.selector)!.textContent).toBe("b");
  });
});

describe("captureDom", () => {
  it("sanitizes scripts, handlers, javascript: URLs and owned overlays", () => {
    mount(`<div id="c" onclick="steal()"><script>secret()</script><a href="javascript:void(0)">x</a><img src="img/a.png" srcset="img/a.png 1x, img/b.png 2x"><div ${OWNED_ATTR}>overlay</div><noscript>n</noscript></div>`);
    const r = captureDom(document.getElementById("c")!, settings());
    const html = serialize(r.outerClone);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("overlay");
    expect(html).not.toContain("noscript");
    expect(html).toContain(`src="${new URL("img/a.png", location.href).href}"`);
    expect(html).toContain(`${new URL("img/b.png", location.href).href} 2x`);
    expect(r.behavior.map((b) => b.kind)).toEqual(expect.arrayContaining(["inline-handler", "javascript-url"]));
    expect(r.scriptsInside).toHaveLength(1);
    expect(r.limitations.join(" ")).toMatch(/script/);
  });

  it("never copies passwords and makes other form values opt-in", () => {
    mount(`<form id="f"><input type="password" value="hunter2"><input name="q" value="query"><input type="hidden" value="csrf-token"><textarea>draft</textarea><input type="submit" value="Go"></form>`);
    const el = document.getElementById("f")!;
    (el.querySelector('input[name="q"]') as HTMLInputElement).value = "typed";
    const off = serialize(captureDom(el, settings()).outerClone);
    expect(off).not.toContain("hunter2");
    expect(off).not.toContain("query");
    expect(off).not.toContain("typed");
    expect(off).not.toContain("csrf-token");
    expect(off).not.toContain("draft");
    expect(off).toContain('value="Go"');
    const on = serialize(captureDom(el, settings({ includeFormValues: true })).outerClone);
    expect(on).toContain("typed");
    expect(on).not.toContain("hunter2");
  });

  it("wraps ancestors in contextual mode and pairs every element", () => {
    mount(`<section class="outer"><div class="mid"><p id="t"><b>x</b></p><i>sibling</i></div></section>`);
    const r = captureDom(document.getElementById("t")!, settings({ htmlMode: "contextual", contextLevels: 2 }));
    expect(r.selectedIndex).toBe(2);
    expect(r.pairs.map((p) => p.orig.localName)).toEqual(["section", "div", "p", "b"]);
    const html = serialize(r.outerClone);
    expect(html.startsWith('<section class="outer"><div class="mid"><p id="t">')).toBe(true);
    expect(html).not.toContain("sibling");
  });

  it("enforces the node limit", () => {
    mount(`<div id="big">${"<span></span>".repeat(20)}</div>`);
    expect(() => captureDom(document.getElementById("big")!, settings({ limits: { ...settings().limits, maxNodes: 10 } }))).toThrow(CaptureError);
  });

  it("serializes open shadow roots declaratively without scripts", () => {
    mount(`<div id="host"></div>`);
    const host = document.getElementById("host")!;
    const sr = host.attachShadow({ mode: "open" });
    sr.innerHTML = `<style>p{color:red}</style><p onclick="x()">inside</p><script>bad()</script>`;
    const html = serialize(captureDom(host, settings()).outerClone);
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain("inside");
    expect(html).not.toContain("bad()");
    expect(html).not.toContain("onclick");
  });
});
