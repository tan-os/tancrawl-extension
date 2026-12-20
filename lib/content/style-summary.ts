// Compact, human-oriented summary of an element's resolved styles. Used by
// the on-page hover card and the side panel's Inspect view.
import type { StyleSummary } from "../shared/types";
import { describeElement } from "./dom-capture";

const WEIGHT_NAMES: Record<string, string> = {
  "100": "Thin",
  "200": "Extra Light",
  "300": "Light",
  "400": "Regular",
  "500": "Medium",
  "600": "Semibold",
  "700": "Bold",
  "800": "Extra Bold",
  "900": "Black",
};

export function weightName(weight: string): string {
  return WEIGHT_NAMES[weight] ?? (Number(weight) ? "" : weight);
}

/** First family of a font-family list, unquoted. */
export function primaryFont(family: string): string {
  return (family.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

export function summarizeStyle(el: Element): StyleSummary {
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const box = (p: string) => ["top", "right", "bottom", "left"].map((s) => cs.getPropertyValue(`${p}-${s}${p === "border" ? "-width" : ""}`)) as StyleSummary["margin"];
  return {
    label: describeElement(el),
    tag: el.localName,
    width: Math.round(r.width),
    height: Math.round(r.height),
    display: cs.display,
    position: cs.position,
    zIndex: cs.zIndex,
    overflow: cs.overflowX === cs.overflowY ? cs.overflowX : `${cs.overflowX} ${cs.overflowY}`,
    opacity: cs.opacity,
    cursor: cs.cursor,
    boxSizing: cs.boxSizing,
    fontFamily: cs.fontFamily,
    fontName: primaryFont(cs.fontFamily),
    fontWeight: cs.fontWeight,
    fontWeightName: weightName(cs.fontWeight),
    fontStyle: cs.fontStyle,
    fontSize: cs.fontSize,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    textAlign: cs.textAlign,
    textTransform: cs.textTransform,
    color: cs.color,
    backgroundColor: cs.backgroundColor,
    backgroundImage: cs.backgroundImage,
    borderRadius: cs.borderRadius,
    borderStyle: cs.borderTopStyle,
    borderColor: cs.borderTopColor,
    boxShadow: cs.boxShadow,
    margin: box("margin"),
    padding: box("padding"),
    border: box("border"),
    gap: cs.rowGap === cs.columnGap ? cs.rowGap : `${cs.rowGap} ${cs.columnGap}`,
    flexDirection: cs.flexDirection,
    justifyContent: cs.justifyContent,
    alignItems: cs.alignItems,
    gridTemplateColumns: cs.gridTemplateColumns,
    transition: cs.transition,
    animation: cs.animationName && cs.animationName !== "none" ? cs.animation : "none",
  };
}

export { boxShorthand } from "../shared/code-formats";
