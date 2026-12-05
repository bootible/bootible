/**
 * A device sighting: what a plugged-in Android handheld calls itself, sent to the
 * registry so a device we don't know yet can be added. It carries the make, the
 * model, the product codename, the chip and its platform, and (optionally) screen
 * sizes, and nothing unique to the unit: no serial, MAC or Android ID. `device` is
 * `ro.product.device`, the product codename (not `AndroidFacts.deviceId`, which is
 * the serial).
 *
 * The codename alone does not name a model: makers reuse the chip platform's name
 * for it (a Retroid Pocket Nova reports "kalama", the Snapdragon 8 Gen 2 platform).
 * The chip is what separates two editions that report the same model.
 *
 * Shared by the device check page and the endpoint that receives it, so both
 * apply the same rules to the same shape. Pure, no Node imports.
 */

import { normaliseResolution } from "./device-match";

export interface Sighting {
  make: string;
  model: string;
  /** The product codename (`ro.product.device`). */
  device: string;
  /** The chip (`ro.soc.model`); empty when the device does not report one. */
  soc: string;
  /** The chip platform (`ro.board.platform`); empty when not reported. */
  platform: string;
  /** Screen sizes as "SHORTxLONG", sorted; empty when none were sent. */
  screens: string[];
}

export type SightingResult = { ok: true; sighting: Sighting } | { ok: false; error: string };

export const SIGHTING_MAX_LENGTH = 64;
export const SIGHTING_MAX_SCREENS = 4;

const KEYS = ["make", "model", "device", "soc", "platform", "screens"];
const SCREEN_SHAPE = /^\d{3,5}x\d{3,5}$/;

function fail(error: string): SightingResult {
  return { ok: false, error };
}

/** C0 (U+0000-001F), DEL and C1 (U+0080-009F) controls. */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

/** Format characters (zero-width and bidi controls among them) and lone surrogates. */
const INVISIBLE_OR_BROKEN = /[\p{Cf}\p{Cs}]/u;

/** Trim and collapse whitespace runs; case is kept as reported. */
function normaliseText(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

function text(name: string, value: unknown): { value: string } | { error: string } {
  if (typeof value !== "string") return { error: `${name} must be a string` };
  // Controls are checked before whitespace is collapsed: a tab or newline inside
  // a value is a control character, not a space to tidy away.
  const trimmed = value.trim();
  if (hasControl(trimmed)) return { error: `${name} has a control character` };
  if (INVISIBLE_OR_BROKEN.test(trimmed)) {
    return { error: `${name} has an invisible or broken character` };
  }
  const s = normaliseText(trimmed);
  if (!s) return { error: `${name} is empty` };
  if (s.length > SIGHTING_MAX_LENGTH) {
    return { error: `${name} is longer than ${SIGHTING_MAX_LENGTH} characters` };
  }
  return { value: s };
}

/** A field a device may not report: missing or blank is "", anything else follows the text rules. */
function optionalText(name: string, value: unknown): { value: string } | { error: string } {
  if (value === undefined || (typeof value === "string" && !value.trim())) return { value: "" };
  return text(name, value);
}

/** Validate and normalise an untrusted JSON value. */
export function parseSighting(body: unknown): SightingResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return fail("a sighting must be an object");
  }
  const obj = body as Record<string, unknown>;
  const extra = Object.keys(obj).find((k) => !KEYS.includes(k));
  if (extra !== undefined) return fail(`unexpected field: ${extra}`);

  const fields: Record<"make" | "model" | "device", string> = { make: "", model: "", device: "" };
  for (const name of ["make", "model", "device"] as const) {
    const r = text(name, obj[name]);
    if ("error" in r) return fail(r.error);
    fields[name] = r.value;
  }
  const chip: Record<"soc" | "platform", string> = { soc: "", platform: "" };
  for (const name of ["soc", "platform"] as const) {
    const r = optionalText(name, obj[name]);
    if ("error" in r) return fail(r.error);
    chip[name] = r.value;
  }

  const rawScreens = obj.screens ?? [];
  if (!Array.isArray(rawScreens)) return fail("screens must be a list");
  if (rawScreens.length > SIGHTING_MAX_SCREENS) {
    return fail(`screens has more than ${SIGHTING_MAX_SCREENS} entries`);
  }
  const screens: string[] = [];
  for (const s of rawScreens) {
    const size = typeof s === "string" && SCREEN_SHAPE.test(s) ? normaliseResolution(s) : undefined;
    if (!size) return fail("each screen must look like 1920x1080");
    screens.push(size);
  }
  screens.sort();

  return { ok: true, sighting: { ...fields, ...chip, screens } };
}

/** A property's value, or "" when the device left it out or filled it with "unknown". */
function reported(value: string | undefined): string {
  const v = value?.trim() ?? "";
  return v.toLowerCase() === "unknown" ? "" : v;
}

/** Build a sighting from getprop values. `screens` is dropped unless sendScreens is true. */
export function buildSighting(
  props: Readonly<Record<string, string>>,
  screens: readonly string[],
  opts: { sendScreens: boolean },
): SightingResult {
  const make = props["ro.product.manufacturer"];
  const model = props["ro.product.model"];
  const device = props["ro.product.device"];
  for (const [name, value] of [
    ["make (ro.product.manufacturer)", make],
    ["model (ro.product.model)", model],
    ["device (ro.product.device)", device],
  ] as const) {
    if (!value?.trim()) return fail(`the device did not report its ${name}`);
  }
  return parseSighting({
    make,
    model,
    device,
    soc: reported(props["ro.soc.model"]),
    platform: reported(props["ro.board.platform"]),
    screens: opts.sendScreens ? [...screens] : [],
  });
}
