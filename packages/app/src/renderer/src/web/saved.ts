import type { ProfilePayload } from "@bootible/core";
import QRCode from "qrcode";
import { StatusMessage, statusLine } from "../components/StatusMessage";
import { enterMedia } from "../features/wizard/screens";
import { el } from "../lib/dom";
import { icon } from "../lib/icons";
import {
  apiBase,
  createLinkClient,
  type LinkClient,
  type LinkEvent,
  LinkStartError,
  qrAddress,
  SignInEnded,
} from "./link";
import { webRegistry } from "./registry";
import { setSavedPasswordSource } from "./saved-password";
import { loadSaved, NO_PASSWORDS, type SavedRow, savedRows } from "./saved-profiles";

// "Use a saved profile": the handheld shows a QR code, the person signs in on
// their phone, and the page lists the account's saved profiles. Nothing is
// typed on the handheld. Pressing a profile loads it into the wizard and goes
// to the last step, which shows what the page could not carry over.

const SCAN = "Scan this with your phone";
const LIST = "Your saved profiles";
const ENDED = "Your sign-in has ended. Scan again.";
const NEW_CODE = "Show a new code";
const TRY_AGAIN = "Try again";
const PASSWORDS_ARRIVED = "Your saved passwords arrived. The script won't ask for them.";
const PASSWORD_INCLUDED = "Your saved Sunshine password is included. The script won't ask for it.";

/** The profile loaded into the wizard: its name and what to say about it on the last step. */
let loaded: { name: string; notes: string[] } | null = null;
/** The account's id for that profile: what its saved password is kept under. */
let loadedId = "";

export function loadedProfile(): Readonly<{ name: string; notes: readonly string[] }> | null {
  return loaded;
}

export function clearLoadedProfile(): void {
  loaded = null;
}

let client: LinkClient | null = null;

/** The loaded profile's saved Sunshine password, once the phone has sent it. */
function loadedPassword(): string | undefined {
  return (loaded && loadedId && client?.password?.(loadedId)) || undefined;
}
setSavedPasswordSource(loadedPassword);

const arrivedMessage = (): HTMLElement =>
  StatusMessage({ kind: "info", message: PASSWORDS_ARRIVED }, { live: true });

/** Saved passwords came from the phone: say so wherever the person is now. */
function passwordsArrived(): void {
  view()?.querySelector<HTMLElement>(".saved-passwords")?.replaceChildren(arrivedMessage());
  if (location.hash === "#media") showNotes();
}
// Every state the view draws takes a number, and leaving the view takes one too:
// an answer that arrives for an older one draws nothing.
let turn = 0;
// loadSaved changes the wizard's state, so two must never run at once.
let pressing = false;

const view = () => document.querySelector<HTMLElement>('.view[data-view="saved"]');
const body = () => view()?.querySelector<HTMLElement>(".saved-body") ?? null;

function setHeading(text: string): void {
  const heading = view()?.querySelector<HTMLElement>("h1");
  if (heading) heading.textContent = text;
}

/** A new state replaced what had focus: start a controller user at its top. */
function focusHeading(): void {
  const heading = view()?.querySelector<HTMLElement>("h1");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** A state whose only way on is one button: put focus on it. */
function show(host: HTMLElement, message: HTMLElement): void {
  host.replaceChildren(message);
  message.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
}

function startProblem(err: unknown): string {
  if (err instanceof LinkStartError && err.status === 0)
    return "Couldn't reach bootible. Check your connection and try again.";
  if (err instanceof LinkStartError && err.status === 429)
    return "Too many tries. Wait a minute, then try again.";
  return "Something went wrong. Try again.";
}

/** The QR code as an element. It is drawn here from the page's own address, so
 *  no text from the server is ever put into the page as markup. */
async function qrCode(address: string): Promise<Element> {
  const markup = await QRCode.toString(address, { type: "svg", errorCorrectionLevel: "M" });
  const svg = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (svg.namespaceURI !== "http://www.w3.org/2000/svg" || svg.localName !== "svg")
    throw new Error("The QR code could not be drawn.");
  const node = document.importNode(svg, true);
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", "QR code to scan with your phone");
  return node;
}

async function showQr(notice?: string): Promise<void> {
  const mine = ++turn;
  const link = client;
  const host = body();
  if (!link || !host) return;
  setHeading(SCAN);
  host.replaceChildren(StatusMessage({ kind: "loading", message: "Getting a code…" }));
  focusHeading();

  const reach = el("div", "saved-reach");
  const onEvent = (e: LinkEvent): void => {
    if (mine !== turn) return;
    if (e.kind === "approved") void showList();
    else if (e.kind === "refused" || e.kind === "expired") {
      turn += 1;
      // There is nothing left to scan, so the heading says what happened and
      // the one way on sits under it.
      setHeading(e.kind === "refused" ? "Your phone said no." : "This code has run out.");
      const again = el("button", "btn-primary", NEW_CODE);
      again.setAttribute("type", "button");
      again.addEventListener("click", () => void showQr());
      const row = el("div", "saved-again");
      row.append(again);
      show(host, row);
    } else {
      reach.replaceChildren(
        ...(e.kind === "unreachable"
          ? [
              StatusMessage(
                {
                  kind: "warning",
                  message: "Couldn't reach bootible. Check your connection and try again.",
                },
                { live: true },
              ),
            ]
          : []),
      );
    }
  };

  let code: string;
  let qr: Element;
  try {
    const started = await link.start(onEvent);
    code = started.code;
    qr = await qrCode(qrAddress(location.origin, started.id, link.key?.() ?? undefined));
  } catch (err) {
    // A newer state owns the client now; leave its polling alone.
    if (mine !== turn) return;
    // A code that started but could not be drawn must not keep being asked about.
    link.stop();
    show(
      host,
      StatusMessage({
        kind: "error",
        message: startProblem(err),
        retryLabel: TRY_AGAIN,
        onRetry: () => void showQr(notice),
      }),
    );
    return;
  }
  if (mine !== turn) return;

  const plate = el("div", "saved-qr");
  plate.append(qr);
  const panel = el("div", "saved-qr-panel");
  if (notice) panel.append(StatusMessage({ kind: "info", message: notice }, { live: true }));
  // The code and its lines sit beside the QR code where there is room, so the
  // whole view fits a handheld's short screen without scrolling.
  const words = el("div", "saved-words");
  words.append(
    el("p", "saved-code", code),
    el("p", "saved-hint", "Your phone will show this code"),
    el("p", "saved-life", "This code lasts 10 minutes."),
  );
  const pair = el("div", "saved-pair");
  pair.append(plate, words);
  panel.append(reach, pair);
  host.replaceChildren(panel);
}

/** Every listed profile, read whole (the list has no device). One that can't be
 *  read is left out; if none can be, or the list can't be read, this throws. */
async function readProfiles(link: LinkClient): Promise<ProfilePayload[]> {
  const listed = (await link.profiles()).filter((p) => !p.deleted);
  const reads = await Promise.allSettled(listed.map((p) => link.profile(p.id)));
  if (reads.some((r) => r.status === "rejected" && r.reason instanceof SignInEnded))
    throw new SignInEnded();
  const read = reads.flatMap((r) =>
    r.status === "fulfilled" && !r.value.deleted ? [r.value] : [],
  );
  if (listed.length > 0 && read.length === 0) throw new Error("No profile could be read.");
  return read;
}

async function showList(): Promise<void> {
  const mine = ++turn;
  const link = client;
  const host = body();
  if (!link || !host) return;
  setHeading(LIST);
  host.replaceChildren(StatusMessage({ kind: "loading", message: "Loading your profiles…" }));
  focusHeading();

  let profiles: ProfilePayload[];
  try {
    profiles = await readProfiles(link);
  } catch (err) {
    if (mine !== turn) return;
    if (err instanceof SignInEnded) return showQr(ENDED);
    show(
      host,
      StatusMessage({
        kind: "error",
        message: "Couldn't load your profiles.",
        retryLabel: TRY_AGAIN,
        onRetry: () => void showList(),
      }),
    );
    return;
  }
  if (mine !== turn) return;

  // Whose account said yes, so a code approved by someone else is noticed before
  // one of their profiles is used. Text only: the email is never markup.
  const email = link.account();
  // The phone may still be opening the saved passwords, so this starts empty
  // and is filled, and read out, when they come.
  const arrived = el("div", "saved-passwords");
  if (link.hasPasswords?.()) arrived.append(arrivedMessage());
  const account = email ? [el("p", "saved-account", `Signed in as ${email}`)] : [];
  link.collectPasswords?.(passwordsArrived);

  if (profiles.length === 0) {
    host.replaceChildren(
      ...account,
      StatusMessage({
        kind: "empty",
        message: "No saved profiles yet. Save one from the bootible app on your computer.",
      }),
    );
    return;
  }

  const status = el("div", "saved-load-status");
  const line = statusLine(status);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const cards = savedRows(profiles, webRegistry()).map((row) => {
    const card = savedCard(row);
    const profile = byId.get(row.id);
    if (row.usable && profile) card.addEventListener("click", () => void press(card, profile));
    return card;
  });
  const list = el("div", "method-list saved-list");
  list.append(...cards);
  host.replaceChildren(...account, arrived, status, list);

  async function press(card: HTMLButtonElement, profile: ProfilePayload): Promise<void> {
    if (pressing) return;
    pressing = true;
    line.clear();
    const wasDisabled = cards.map((c) => c.getAttribute("aria-disabled") === "true");
    for (const c of cards) c.setAttribute("aria-disabled", "true");
    card.setAttribute("aria-busy", "true");
    const spinner = el("span", "status-spinner");
    card.querySelector(".method-meta")?.append(spinner);
    // Whatever was loaded before is being replaced, so its notes no longer apply.
    loaded = null;
    try {
      const { notes } = await loadSaved(profile);
      // The view was left while this loaded: the person is doing something else now.
      if (mine !== turn) return;
      loaded = { name: profile.name, notes };
      loadedId = profile.id;
      location.hash = "media";
    } catch {
      cards.forEach((c, i) => {
        if (!wasDisabled[i]) c.removeAttribute("aria-disabled");
      });
      card.removeAttribute("aria-busy");
      spinner.remove();
      line.set({ kind: "error", message: "Couldn't load that profile. Try again." });
    } finally {
      pressing = false;
    }
  }
}

/** A profile as a card, shaped like the platform and device cards. One the page
 *  can't set up stays focusable, so its reason can be reached and read. */
function savedCard(row: SavedRow): HTMLButtonElement {
  const card = el("button", "method-card saved-card");
  card.type = "button";
  const main = el("span", "method-main");
  main.append(el("span", "method-name", row.name), el("span", "method-desc", row.deviceName));
  if (row.why) main.append(el("span", "method-desc saved-why", row.why));
  const meta = el("span", "method-meta");
  if (row.usable) {
    const arrow = el("span", "arrow");
    arrow.append(icon("arrow-right"));
    meta.append(arrow);
  } else {
    card.setAttribute("aria-disabled", "true");
  }
  card.append(main, meta);
  return card;
}

/** The `saved` route. Signed in already (back from another screen within the
 *  hour): the list, with no new code. Otherwise a QR code to scan. */
export function enterSaved(given?: LinkClient): Promise<void> {
  if (given && client && given !== client) client.stop();
  client = given ?? client ?? createLinkClient(apiBase(location.hostname));
  return client.signedIn() ? showList() : showQr();
}

/** The `media` route on the web: the last step, with what the page could not
 *  carry over from a loaded profile above it. */
export function enterLastStep(): Promise<void> {
  const entered = enterMedia();
  showNotes();
  return entered;
}

function showNotes(): void {
  const main = document.querySelector<HTMLElement>("#media-main");
  if (!main) return;
  main.querySelector(":scope > .saved-notes")?.remove();
  if (!loaded || loaded.notes.length === 0) return;
  // The note about passwords is written when the profile loads; the password
  // may come from the phone after that.
  const notes = loadedPassword()
    ? loaded.notes.map((note) => (note === NO_PASSWORDS ? PASSWORD_INCLUDED : note))
    : loaded.notes;
  const box = el("section", "saved-notes");
  box.append(el("h2", "saved-notes-title", `From your saved profile “${loaded.name}”`));
  const list = el("ul", "saved-notes-list");
  list.append(...notes.map((note) => el("li", "", note)));
  box.append(list);
  main.prepend(box);
}

// Leaving the view stops the polling, and anything still on its way draws nothing.
window.addEventListener("hashchange", () => {
  if (location.hash === "#saved") return;
  turn += 1;
  client?.stop();
});

// A platform or device picked by hand starts a setup of the person's own, so
// the notes about a loaded profile no longer describe it.
document.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("[data-pick]")) clearLoadedProfile();
});
