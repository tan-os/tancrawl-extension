// Export a page's color palette (Styles tab → Export palette).
import type { PageColor } from "./types";

export type PaletteFormat = "css" | "scss" | "json" | "tailwind" | "txt";

export const PALETTE_FORMATS: { format: PaletteFormat; label: string; ext: string; mime: string }[] = [
  { format: "css", label: "CSS variables", ext: "css", mime: "text/css" },
  { format: "scss", label: "SCSS variables", ext: "scss", mime: "text/x-scss" },
  { format: "json", label: "JSON", ext: "json", mime: "application/json" },
  { format: "tailwind", label: "Tailwind colors", ext: "js", mime: "text/javascript" },
  { format: "txt", label: "Plain hex list", ext: "txt", mime: "text/plain" },
];

/** Colors are named by rank of use: color-1 is the most used. */
export function paletteFile(colors: PageColor[], format: PaletteFormat, source = ""): string {
  const named = colors.map((c, i) => ({ name: `color-${i + 1}`, ...c }));
  const header = source ? `Palette of ${source}` : "Palette";
  switch (format) {
    case "css":
      return `/* ${header} (most used first) */\n:root {\n${named.map((c) => `  --${c.name}: ${c.hex}; /* ${c.uses.join(", ")} · ${c.count}× */`).join("\n")}\n}\n`;
    case "scss":
      return `// ${header} (most used first)\n${named.map((c) => `$${c.name}: ${c.hex}; // ${c.uses.join(", ")} · ${c.count}×`).join("\n")}\n`;
    case "json":
      return `${JSON.stringify({ source, colors: named.map((c) => ({ name: c.name, hex: c.hex, uses: c.uses, count: c.count })) }, null, 2)}\n`;
    case "tailwind":
      return `// ${header}: add to theme.extend.colors in tailwind.config.js\nexport default {\n  page: {\n${named.map((c) => `    "${c.name.replace("color-", "")}": "${c.hex}",`).join("\n")}\n  },\n};\n`;
    case "txt":
      return `${named.map((c) => c.hex).join("\n")}\n`;
  }
}
