// Builds every app icon file from one parametric drawing of the mark: a yellow B
// with a black inside, the bottom-left cut and a thin black edge, on a
// transparent background. The B is redrawn for each size with its straight edges
// and stroke widths on whole pixels, then rasterised at exactly that size, so
// Windows never has to scale it (it asks for each of SIZES at some display scale).
// 96px and up also carry the controller buttons.
// Usage: node make-icons.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..", "..");
const sharp = createRequire(import.meta.url)("sharp");

const YELLOW = "#f5c400";
const BLACK = "#15130a";
const PAD = "#8d8c96";
const DOTS = [
  [764.5, 846.4, "#2F5BD8"],
  [861.5, 943.4, "#E4202E"],
  [764.5, 1040.4, "#F5C400"],
  [667.5, 943.4, "#1FA34A"],
];
const SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
const BUTTONS_FROM = 96;
const f = (n) => +n.toFixed(3);

/** The icon as an SVG document, drawn for an N×N pixel canvas. */
function icon(N) {
  // The source mark is 884×1069 units with its top-left at (301, 236).
  const edge = Math.max(1, Math.round(N / 24));
  const Y0 = Math.max(1, Math.round(N * 0.04)) + edge;
  const Y1 = N - Y0;
  const H = Y1 - Y0;
  const u = H / 1069;
  const X0 = Math.round((N - Math.round(884 * u)) / 2);
  const X1 = X0 + Math.round(884 * u);
  const bar = Math.max(2, Math.round(170 * u));
  const stem = Math.max(2, Math.round(213 * u));
  const cut = Math.max(1, Math.round(100 * u));
  const Ru = 285 * u;
  const Rl = 305 * u;
  const corner = 190 * u;
  const rf = 60 * u;
  const cu = [X1 - Ru, Y0 + Ru];
  const cl = [X1 - Rl, Y1 - Rl];
  // Where the upper and lower bowls meet: the right-hand crossing of two circles.
  const dx = cl[0] - cu[0];
  const dy = cl[1] - cu[1];
  const L = Math.hypot(dx, dy);
  const a = (Ru * Ru - Rl * Rl + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(0, Ru * Ru - a * a));
  const p1 = [cu[0] + (a * dx - h * dy) / L, cu[1] + (a * dy + h * dx) / L];
  const p2 = [cu[0] + (a * dx + h * dy) / L, cu[1] + (a * dy - h * dx) / L];
  const waist = p1[0] > p2[0] ? p1 : p2;
  const rad = (deg) => (deg * Math.PI) / 180;
  const ri = Ru - bar;
  const rj = Rl - bar;
  const lower = [cl[0] + rj * Math.cos(rad(-54.47)), cl[1] + rj * Math.sin(rad(-54.47))];
  const upper = [cu[0] + ri * Math.cos(rad(54.07)), cu[1] + ri * Math.sin(rad(54.07))];
  const fx = X0 + stem;
  const ft = Y0 + bar;
  const fb = Y1 - bar;
  const body = `M${f(X0 + corner)} ${Y0} L${f(cu[0])} ${Y0} A${f(Ru)} ${f(Ru)} 0 0 1 ${f(waist[0])} ${f(waist[1])} A${f(Rl)} ${f(Rl)} 0 0 1 ${f(cl[0])} ${Y1} L${X0} ${Y1} L${X0} ${f(Y0 + corner)} A${f(corner)} ${f(corner)} 0 0 1 ${f(X0 + corner)} ${Y0} Z`;
  const face = `M${fx} ${f(ft + rf)} L${fx} ${f(fb - rf)} A${f(rf)} ${f(rf)} 0 0 0 ${f(fx + rf)} ${fb} L${f(cl[0])} ${fb} A${f(rj)} ${f(rj)} 0 0 0 ${f(lower[0])} ${f(lower[1])} A${f(170 * u)} ${f(170 * u)} 0 0 1 ${f(upper[0])} ${f(upper[1])} A${f(ri)} ${f(ri)} 0 0 0 ${f(cu[0])} ${ft} L${f(fx + rf)} ${ft} A${f(rf)} ${f(rf)} 0 0 0 ${fx} ${f(ft + rf)} Z`;
  // A 45-degree band across the stem, ending in the bottom-left corner.
  const slash = `M${X0} ${Y1 - cut} L${fx} ${Y1 - cut - stem} L${fx} ${Y1 - stem} L${X0} ${Y1} Z`;
  let buttons = "";
  if (N >= BUTTONS_FROM) {
    const x = (v) => f(X0 + (v - 301) * u);
    const y = (v) => f(Y0 + (v - 236) * u);
    const r = f(16 * u);
    buttons += `<rect x="${x(724.5)}" y="${y(468.9)}" width="${f(80 * u)}" height="${f(220 * u)}" rx="${r}" fill="${PAD}"/>`;
    buttons += `<rect x="${x(654.5)}" y="${y(538.9)}" width="${f(220 * u)}" height="${f(80 * u)}" rx="${r}" fill="${PAD}"/>`;
    for (const [cx, cy, fill] of DOTS) {
      buttons += `<circle cx="${x(cx)}" cy="${y(cy)}" r="${f(52 * u)}" fill="${fill}"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}" viewBox="0 0 ${N} ${N}"><path fill="${BLACK}" stroke="${BLACK}" stroke-width="${edge * 2}" stroke-linejoin="round" d="${body}"/><path fill="${YELLOW}" d="${body}"/><path fill="${BLACK}" d="${face}"/><path fill="${BLACK}" d="${slash}"/>${buttons}</svg>`;
}

const raster = (N) => sharp(Buffer.from(icon(N)), { density: 72 }).ensureAlpha();

// One .ico image: a 32-bit bottom-up bitmap followed by an empty 1-bit mask.
async function bitmap(N) {
  const rgba = await raster(N).raw().toBuffer();
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(N, 4);
  header.writeInt32LE(N * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(N * N * 4);
  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) {
      const from = ((N - 1 - row) * N + col) * 4;
      const to = (row * N + col) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(Math.ceil(N / 32) * 4 * N)]);
}

const images = [];
for (const N of SIZES) images.push(N === 256 ? await raster(N).png().toBuffer() : await bitmap(N));
const dir = Buffer.alloc(6 + SIZES.length * 16);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(SIZES.length, 4);
let offset = dir.length;
for (const [i, N] of SIZES.entries()) {
  const at = 6 + i * 16;
  dir[at] = N === 256 ? 0 : N;
  dir[at + 1] = N === 256 ? 0 : N;
  dir.writeUInt16LE(1, at + 4);
  dir.writeUInt16LE(32, at + 6);
  dir.writeUInt32LE(images[i].length, at + 8);
  dir.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
}
writeFileSync(join(here, "..", "icon.ico"), Buffer.concat([dir, ...images]));
await raster(512).png().toFile(join(here, "..", "icon-512.png"));

// Scalable copies for the app itself: the full drawing for the welcome screen,
// and the plain 32px drawing for the header (shown at 32px) and the favicon.
const assets = join(repo, "packages/app/src/renderer/src/assets");
writeFileSync(join(here, "app-icon.svg"), icon(256));
writeFileSync(join(assets, "app-icon.svg"), icon(256));
writeFileSync(join(assets, "app-icon-32.svg"), icon(32));

// Browser tabs draw a favicon at 16 to 32px, so these stay the plain B.
const favicon = await raster(48).png().toBuffer();
writeFileSync(join(repo, "docs-site/docs/assets/favicon.png"), favicon);
writeFileSync(join(repo, "cloudflare/favicon.png"), favicon);

// The landing page header shows the same 32px drawing as the app header, and
// its "coming soon" screen shows the full one.
writeFileSync(join(repo, "cloudflare/app-icon-32.svg"), icon(32));
writeFileSync(join(repo, "cloudflare/app-icon.svg"), icon(256));

console.log("icon.ico", SIZES.join(" "), "+ icon-512.png, app-icon.svg, favicons");
