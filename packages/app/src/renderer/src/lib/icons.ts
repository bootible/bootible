/**
 * The app's one icon set (DESIGN.md "Icons"): simple line icons drawn inline as
 * SVG with `currentColor`, so an icon always takes the colour of the text beside
 * it. No emoji and no unicode glyphs stand in for icons anywhere.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

/** Each icon is a list of path `d` strings on a 24×24 grid. */
const PATHS = {
  "arrow-right": ["M5 12h14", "m13 6 6 6-6 6"],
  "arrow-left": ["M19 12H5", "m11 6-6 6 6 6"],
  check: ["m5 12.5 4.5 4.5L19 7.5"],
  x: ["M6 6l12 12", "M18 6 6 18"],
  minus: ["M6 12h12"],
  warning: ["M12 4 2.5 20h19L12 4z", "M12 10v4.5", "M12 17.5v.01"],
  info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5.5", "M12 7.5v.01"],
  eye: [
    "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z",
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  ],
  "eye-off": [
    "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z",
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    "M4 4l16 16",
  ],
  eject: ["M12 5 4.5 14h15L12 5z", "M5 19h14"],
  refresh: ["M20 12a8 8 0 1 1-2.6-5.9", "M20 4v5h-5"],
  "chevron-down": ["m6 9 6 6 6-6"],
  "chevron-right": ["m9 6 6 6-6 6"],
  "external-link": [
    "M14 4h6v6",
    "M20 4l-9 9",
    "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  ],
  usb: ["M9 3h6v5H9z", "M7 8h10v6a5 5 0 0 1-10 0V8z", "M12 19v2"],
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "m16 16 4.5 4.5"],
  copy: [
    "M10 8h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z",
    "M5 16a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1",
  ],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13", "M10 11v5", "M14 11v5"],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof PATHS;

export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export interface IconOptions {
  /** An accessible name. Without one the icon is decorative (`aria-hidden`):
   *  the text beside it carries the meaning. */
  label?: string;
}

/** An inline `<svg>` icon. Sized by CSS (`.icon`), coloured by `currentColor`. */
export function icon(name: IconName, options: IconOptions = {}): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("focusable", "false");
  if (options.label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", options.label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** Put an icon before (default) or after an element's existing content, e.g. the
 *  arrow after a button's label. Returns the element. */
export function withIcon<T extends HTMLElement>(
  target: T,
  name: IconName,
  position: "before" | "after" = "before",
): T {
  target.classList.add("has-icon");
  if (position === "before") target.prepend(icon(name));
  else target.append(icon(name));
  return target;
}
