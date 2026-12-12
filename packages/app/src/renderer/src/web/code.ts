import type { Profile } from "@bootible/core";
import type { MediaActionMethod, MediaActionResult } from "../components/MediaBuilder";
import { StatusMessage } from "../components/StatusMessage";
import { el } from "../lib/dom";
import { session } from "../lib/session";
import { apiBase } from "./link";
import { currentChoices, loadChoices } from "./saved-profiles";
import {
  isWallpaperBase64,
  setWebWallpaper,
  toBase64,
  wallpaperBytes,
  webWallpaper,
} from "./wallpaper";

// "Send to my handheld": choices made on one device, carried to the handheld
// with six taps. The last step saves them on bootible for a week and shows a
// short code. On the handheld, the same page's "Enter a code" screen is a pad of
// big buttons, so nothing is typed on an on-screen keyboard and no command is
// run. The choices are loaded into the page and the script is made there, in
// the browser, as it is for a download.
//
// The choices hold no passwords, and anyone who has the code can read them.
// A Desktop Mode wallpaper chosen on the page goes with them: the one case
// where a picture is uploaded, kept and deleted with the code.

/** No 0, O, 1, I or L: the same alphabet the API makes codes from. */
export const CODE_KEYS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;

const REQUEST_TIMEOUT_MS = 10_000;
/** A picture is a few megabytes; a slow connection needs longer to carry it. */
const PICTURE_TIMEOUT_MS = 60_000;

/** Choices only the desktop app uses, or that name a file on one computer. */
const LEFT_OUT = ["buildId", "wallpaperPath", "lockscreenPath"];

export interface KeptChoices {
  deviceId: string;
  pickerKind: string;
  profile: { ui: Record<string, unknown>; baseId?: string };
  /** On a read: a Desktop Mode wallpaper is kept with the choices. */
  wallpaper?: boolean;
}

/** Why a save or a read did not work, in words for the person. */
export class CodeError extends Error {
  constructor(
    message: string,
    /** The code itself was the problem, so the pad should be cleared. */
    readonly wrongCode = false,
  ) {
    super(message);
    this.name = "CodeError";
  }
}

const UNREACHABLE = "Couldn't reach bootible. Check your connection and try again.";
const TOO_MANY = "Too many tries. Wait a minute, then try again.";
const WENT_WRONG = "Something went wrong. Try again.";

async function post(
  path: string,
  body: unknown,
  get: typeof fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await get(`${apiBase(location.hostname)}${path}`, {
      method: "POST",
      // A form names its own content type, with the boundary between its parts.
      ...(body instanceof FormData
        ? { body }
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      credentials: "omit",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new CodeError(UNREACHABLE);
  }
}

/** The picture that goes with the choices: only a SteamOS handheld takes one. */
function wallpaperToSend(): string | undefined {
  return session.deviceOs === "windows" ? undefined : webWallpaper()?.base64;
}

/** The choices on screen, as they are sent: no passwords, no file paths. */
export function choicesToSend(): KeptChoices | null {
  const profile = currentChoices();
  if (!profile) return null;
  const ui = { ...profile.ui };
  for (const key of LEFT_OUT) delete ui[key];
  return {
    deviceId: session.deviceId,
    pickerKind: session.pickerKind,
    profile: profile.baseId ? { ui, baseId: profile.baseId } : { ui },
  };
}

/** Saves the choices on bootible and returns their code. */
export async function sendChoices(
  get: typeof fetch = fetch,
): Promise<{ code: string; expiresAt: number }> {
  const choices = choicesToSend();
  if (!choices) throw new CodeError("Choose a device first.");
  const wallpaper = wallpaperToSend();
  let body: KeptChoices | FormData = choices;
  if (wallpaper) {
    body = new FormData();
    body.set("choices", JSON.stringify(choices));
    body.set(
      "wallpaper",
      new Blob([wallpaperBytes(wallpaper)], { type: "image/jpeg" }),
      "wallpaper.jpg",
    );
  }
  const res = await post(
    "/api/setups",
    body,
    get,
    wallpaper ? PICTURE_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
  );
  if (res.status === 429) throw new CodeError(TOO_MANY);
  if (!res.ok) throw new CodeError(WENT_WRONG);
  const saved = (await res.json().catch(() => null)) as { code?: unknown; expiresAt?: unknown };
  if (typeof saved?.code !== "string" || typeof saved.expiresAt !== "number")
    throw new CodeError(WENT_WRONG);
  return { code: saved.code, expiresAt: saved.expiresAt };
}

function asChoices(value: unknown): KeptChoices | null {
  const kept = value as Partial<KeptChoices> | null;
  if (!kept || typeof kept.deviceId !== "string") return null;
  const ui = kept.profile?.ui;
  if (!ui || typeof ui !== "object" || Array.isArray(ui)) return null;
  const baseId = typeof kept.profile?.baseId === "string" ? kept.profile.baseId : undefined;
  return {
    deviceId: kept.deviceId,
    pickerKind: typeof kept.pickerKind === "string" ? kept.pickerKind : "",
    profile: { ui, baseId },
    wallpaper: kept.wallpaper === true,
  };
}

/** The wallpaper kept with a code's choices, as base64 text. */
async function readWallpaper(code: string, get: typeof fetch): Promise<string> {
  const res = await post("/api/setups/wallpaper", { code }, get, PICTURE_TIMEOUT_MS);
  if (res.status === 429) throw new CodeError(TOO_MANY);
  if (!res.ok) throw new CodeError(WENT_WRONG);
  const base64 = toBase64(new Uint8Array(await res.arrayBuffer().catch(() => new ArrayBuffer(0))));
  if (!isWallpaperBase64(base64)) throw new CodeError(WENT_WRONG);
  return base64;
}

/** Reads the choices kept under a code and loads them into the page. */
export async function useCode(code: string, get: typeof fetch = fetch): Promise<void> {
  const res = await post("/api/setups/read", { code }, get);
  if (res.status === 429) throw new CodeError(TOO_MANY);
  if (res.status === 404 || res.status === 400)
    throw new CodeError(
      "That code isn't known. Check it against the other screen. Codes last 7 days.",
      true,
    );
  if (!res.ok) throw new CodeError(WENT_WRONG);
  const kept = asChoices(await res.json().catch(() => null));
  if (!kept) throw new CodeError(WENT_WRONG);
  // Before anything is loaded, so a picture that does not arrive loads nothing
  // and Try again starts from the same place.
  const wallpaper = kept.wallpaper ? await readWallpaper(code, get) : undefined;
  const profile: Profile = {
    name: "",
    deviceModel: kept.deviceId,
    baseId: kept.profile.baseId,
    ui: kept.profile.ui,
    // A code never carries a password; the script asks for it when it runs.
    secrets: {},
  };
  try {
    await loadChoices(kept.deviceId, profile);
  } catch {
    throw new CodeError("That setup is for a device this page can't set up.", true);
  }
  session.pickerKind = kept.pickerKind;
  setWebWallpaper(wallpaper ? { name: "wallpaper.jpg", base64: wallpaper } : undefined);
}

/** The code as it is read out and shown: two groups of three. */
export function spaced(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** The last step's second way: save the choices and show their code. */
export function sendToHandheld(get: typeof fetch = fetch): MediaActionMethod {
  return {
    kind: "action",
    id: "send",
    label: "Send to my handheld",
    intro: `For when you are choosing on a PC or a phone. Saves these choices on bootible for 7 days and gives you a 6-character code. On the handheld, open bootible.dev/setup, choose Enter a code and tap it in. Passwords are never sent. ${
      wallpaperToSend()
        ? "Your wallpaper picture is uploaded with the choices and deleted with them after 7 days. Anyone who has the code can read the choices and see the picture."
        : "Anyone who has the code can read the choices."
    }`,
    actionLabel: "Get a code",
    run: async (): Promise<MediaActionResult> => {
      try {
        const { code, expiresAt } = await sendChoices(get);
        const until = new Date(expiresAt).toLocaleDateString(undefined, {
          day: "numeric",
          month: "long",
        });
        return {
          kind: "done",
          receipt: {
            eyebrow: "Saved",
            title: `Your code is ${spaced(code)}`,
            sub: "On the handheld, open bootible.dev/setup, choose Enter a code and tap it in. Your choices open there, ready to download. Nothing on the handheld has changed yet.",
            rows: [
              ["device", session.deviceName],
              ["code", spaced(code)],
              ["works until", until],
            ],
          },
        };
      } catch (err) {
        return {
          kind: "error",
          error: { message: err instanceof CodeError ? err.message : WENT_WRONG },
        };
      }
    },
  };
}

// ── The "Enter a code" screen ───────────────────────────────────────────────

const view = () => document.querySelector<HTMLElement>('.view[data-view="code"]');

let typed = "";
let busy = false;
// Leaving the screen takes a number, so an answer that arrives later does nothing.
let turn = 0;

function draw(): void {
  const slots = view()?.querySelectorAll<HTMLElement>(".code-slot") ?? [];
  slots.forEach((slot, i) => {
    slot.textContent = typed[i] ?? "";
    slot.classList.toggle("is-filled", i < typed.length);
  });
  const shown = view()?.querySelector<HTMLElement>(".code-shown");
  shown?.setAttribute(
    "aria-label",
    typed ? `Code so far: ${typed.split("").join(" ")}` : "No characters entered yet",
  );
  const back = view()?.querySelector<HTMLButtonElement>("[data-code-delete]");
  if (back) back.disabled = typed.length === 0 || busy;
}

function say(node: HTMLElement | null): void {
  view()
    ?.querySelector<HTMLElement>(".code-status")
    ?.replaceChildren(...(node ? [node] : []));
}

function setBusy(on: boolean): void {
  busy = on;
  for (const key of view()?.querySelectorAll<HTMLButtonElement>(".code-key") ?? [])
    key.disabled = on;
  draw();
}

async function submit(get: typeof fetch): Promise<void> {
  const mine = turn;
  setBusy(true);
  say(StatusMessage({ kind: "loading", message: "Getting your choices…" }));
  try {
    await useCode(typed, get);
    if (mine !== turn) return;
    afterLoad();
    location.hash = "media";
  } catch (err) {
    if (mine !== turn) return;
    const problem = err instanceof CodeError ? err : new CodeError(WENT_WRONG);
    if (problem.wrongCode) typed = "";
    setBusy(false);
    const retry = problem.wrongCode
      ? {}
      : { retryLabel: "Try again", onRetry: () => void submit(get) };
    say(StatusMessage({ kind: "error", message: problem.message, ...retry }));
    if (problem.wrongCode) view()?.querySelector<HTMLButtonElement>(".code-key")?.focus();
  }
}

function press(char: string, get: typeof fetch): void {
  if (busy || typed.length >= CODE_LENGTH) return;
  if (typed.length === 0) say(null);
  typed += char;
  draw();
  if (typed.length === CODE_LENGTH) void submit(get);
}

function erase(): void {
  if (busy || typed.length === 0) return;
  typed = typed.slice(0, -1);
  say(null);
  draw();
}

// What the page does once a code's choices are loaded (web/main passes it).
let afterLoad: () => void = () => {};

function build(get: typeof fetch): void {
  const host = view()?.querySelector<HTMLElement>(".code-body");
  if (!host || host.querySelector(".code-pad")) return;

  const shown = el("div", "code-shown");
  shown.setAttribute("role", "img");
  for (let i = 0; i < CODE_LENGTH; i += 1) shown.append(el("span", "code-slot"));

  const pad = el("div", "code-pad");
  pad.setAttribute("role", "group");
  pad.setAttribute("aria-label", "Code characters");
  for (const char of CODE_KEYS) {
    const key = el("button", "code-key", char);
    key.setAttribute("type", "button");
    key.addEventListener("click", () => press(char, get));
    pad.append(key);
  }
  const back = el("button", "code-key code-delete", "Delete");
  back.setAttribute("type", "button");
  back.setAttribute("data-code-delete", "");
  back.addEventListener("click", erase);
  pad.append(back);

  host.replaceChildren(shown, el("div", "code-status"), pad);

  // A real keyboard works too, for a person entering the code on a PC.
  view()?.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const char = event.key.toUpperCase();
    if (event.key === "Backspace") {
      event.preventDefault();
      erase();
    } else if (char.length === 1 && CODE_KEYS.includes(char)) {
      // Enter and Space on a focused pad button are that button's own click.
      event.preventDefault();
      press(char, get);
    }
  });
}

/** The `code` route: an empty pad, with focus on its first button. */
export function enterCode(onLoaded: () => void = () => {}, get: typeof fetch = fetch): void {
  afterLoad = onLoaded;
  build(get);
  turn += 1;
  typed = "";
  say(null);
  setBusy(false);
  view()?.querySelector<HTMLButtonElement>(".code-key")?.focus({ preventScroll: true });
}

window.addEventListener("hashchange", () => {
  if (location.hash !== "#code") turn += 1;
});
