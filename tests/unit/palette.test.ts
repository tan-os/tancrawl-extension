import { describe, expect, it } from "vitest";
import { paletteFile } from "../../lib/shared/palette";
import type { PageColor } from "../../lib/shared/types";

const colors: PageColor[] = [
  { hex: "#1d1d1f", count: 40, uses: ["text"] },
  { hex: "#0071e3", count: 9, uses: ["background", "border"] },
];

describe("paletteFile", () => {
  it("names colors by rank in every format", () => {
    expect(paletteFile(colors, "css")).toContain("--color-1: #1d1d1f;");
    expect(paletteFile(colors, "css")).toContain("--color-2: #0071e3;");
    expect(paletteFile(colors, "scss")).toContain("$color-2: #0071e3;");
    expect(paletteFile(colors, "tailwind")).toContain('"1": "#1d1d1f",');
    expect(paletteFile(colors, "txt")).toBe("#1d1d1f\n#0071e3\n");
    const json = JSON.parse(paletteFile(colors, "json", "https://x.test/"));
    expect(json).toEqual({ source: "https://x.test/", colors: [
      { name: "color-1", hex: "#1d1d1f", uses: ["text"], count: 40 },
      { name: "color-2", hex: "#0071e3", uses: ["background", "border"], count: 9 },
    ] });
  });
});
