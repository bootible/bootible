/**
 * "Send to my handheld": the choices made on the setup page, kept for a week
 * under a short code. The handheld's own page reads them back and makes the
 * script there, so this worker never makes or serves a script.
 *
 * The choices hold no passwords. Anyone who has the code can read them, so the
 * check below refuses anything that looks like one before it is stored.
 */
import type { KVNamespace } from "@cloudflare/workers-types";

/** No 0, O, 1, I or L: they are misread from one screen to another. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** Seven days. */
export const SETUP_TTL_SECONDS = 7 * 24 * 60 * 60;
/** The most a set of choices may be, as JSON. A long list of apps and several
 *  SSH public keys is a few thousand characters. */
export const MAX_SETUP_CHARS = 16_384;

const MAX_DEPTH = 6;
const MAX_ENTRIES = 600;
const KEY_PREFIX = "setup:";

/** What the page sends and gets back. */
export interface SetupChoices {
  deviceId: string;
  pickerKind: string;
  profile: { ui: Record<string, unknown>; baseId?: string };
}

/** Key names that are choices about a password, not a password. */
const NOT_SECRETS = new Set(["sunshinePromptPass", "promptPass", "passwordManagers"]);
const SECRET_KEY = /pass|secret|token|credential/i;

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when every value is JSON a profile's choices could hold, and no key
 *  names a secret. `budget` counts values so a huge body is not walked whole. */
function choicesOnly(value: unknown, depth: number, budget: { left: number }): boolean {
  budget.left -= 1;
  if (budget.left < 0 || depth > MAX_DEPTH) return false;
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((v) => choicesOnly(v, depth + 1, budget));
  if (!plainObject(value)) return false;
  return Object.entries(value).every(
    ([key, v]) =>
      (NOT_SECRETS.has(key) || !SECRET_KEY.test(key)) && choicesOnly(v, depth + 1, budget),
  );
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

/** The body as choices, or null when it is anything else. Only the known keys
 *  are taken, so a `secrets` block, or any key beside them, is refused. */
export function parseSetup(body: unknown): SetupChoices | null {
  if (!plainObject(body) || !exactKeys(body, ["deviceId", "pickerKind", "profile"])) return null;
  const { deviceId, pickerKind, profile } = body;
  if (typeof deviceId !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(deviceId)) return null;
  if (pickerKind !== undefined && (typeof pickerKind !== "string" || pickerKind.length > 40))
    return null;
  if (!plainObject(profile) || !exactKeys(profile, ["ui", "baseId"])) return null;
  const { ui, baseId } = profile;
  if (!plainObject(ui)) return null;
  if (baseId !== undefined && (typeof baseId !== "string" || baseId.length > 60)) return null;
  if (!choicesOnly(ui, 0, { left: MAX_ENTRIES })) return null;
  const choices: SetupChoices = {
    deviceId,
    pickerKind: pickerKind ?? "",
    profile: baseId === undefined ? { ui } : { ui, baseId },
  };
  return JSON.stringify(choices).length <= MAX_SETUP_CHARS ? choices : null;
}

export function newCode(): string {
  // Bytes at or above the largest multiple of the alphabet's length are thrown
  // away, so every character is equally likely.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < limit && code.length < CODE_LENGTH)
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return code;
}

/** Stores the choices under a code nobody holds yet. Null when no free code was
 *  found in a few tries, which would take hundreds of millions of live codes. */
export async function saveSetup(
  kv: KVNamespace,
  choices: SetupChoices,
  now: number,
  code: () => string = newCode,
): Promise<{ code: string; expiresAt: number } | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = code();
    if ((await kv.get(KEY_PREFIX + candidate)) !== null) continue;
    await kv.put(KEY_PREFIX + candidate, JSON.stringify(choices), {
      expirationTtl: SETUP_TTL_SECONDS,
    });
    return { code: candidate, expiresAt: now + SETUP_TTL_SECONDS * 1000 };
  }
  return null;
}

/** The choices kept under a code, or null when there are none (never made, or
 *  past their week). What was stored is checked again on the way out. */
export async function readSetup(kv: KVNamespace, code: string): Promise<SetupChoices | null> {
  if (!CODE_PATTERN.test(code)) return null;
  const stored = await kv.get(KEY_PREFIX + code);
  if (stored === null) return null;
  try {
    return parseSetup(JSON.parse(stored));
  } catch {
    return null;
  }
}
