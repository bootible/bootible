// The header's account menu and the two header actions that can throw work away:
// Sign out and the brand "home" button. Both are refused while a long job runs or
// while a one-time code is on screen, with a short message saying why.
import { session, setAccountSkipped } from "../../lib/session";
import { cloud as cloudHandle } from "./shared";

// Re-bind to a module const so `if (!cloud) return` narrows into nested callbacks.
const cloud = cloudHandle;

export interface AccountState {
  signedIn: boolean;
  email?: string;
  twoFactorEnabled?: boolean;
}

/** How long the "can't do that right now" note stays in the header. */
const NOTE_MS = 6000;

/**
 * Why leaving the current screen must wait, or null when it is safe. A one-time
 * code on screen comes first: it can never be shown again.
 */
export function leaveBlocker(secretNote: string | null, jobs: { label: string }[]): string | null {
  if (secretNote) return secretNote;
  const first = jobs[0];
  if (!first) return null;
  if (jobs.length === 1) {
    return `${first.label} is still running. Wait for it to finish, or cancel it, first.`;
  }
  return `${jobs.length} things are still running. Wait for them to finish, or cancel them, first.`;
}

/** The note of the one-time code currently on screen, if any. */
function secretOnScreen(): string | null {
  const view = document.body.dataset.view ?? "";
  for (const node of document.querySelectorAll<HTMLElement>(
    `.view[data-view="${view}"] [data-guard-leave]`,
  )) {
    if (!node.closest("[hidden]")) return node.dataset.guardLeave ?? null;
  }
  return null;
}

let noteTimer: ReturnType<typeof setTimeout> | undefined;
function showNote(text: string): void {
  const note = document.querySelector<HTMLElement>("#shell-note");
  if (!note) return;
  note.textContent = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    note.textContent = "";
  }, NOTE_MS);
}

/** True when leaving is safe; otherwise says why in the header and returns false. */
export async function canLeave(): Promise<boolean> {
  let jobs: { label: string }[] = [];
  try {
    jobs = (await window.bootible?.activeJobs?.()) ?? [];
  } catch {
    // Can't tell: don't trap the user behind a failed check.
  }
  const reason = leaveBlocker(secretOnScreen(), jobs);
  if (reason) showNote(reason);
  return reason === null;
}

function closeMenu(): void {
  const menu = document.querySelector<HTMLElement>("#account-menu");
  if (menu?.matches(":popover-open")) menu.hidePopover();
}

/** Reflect the account in the header menu: the email with two-factor and Sign
 *  out when signed in, "No account" with Sign in otherwise. */
export function renderAccount(state: AccountState): void {
  const btn = document.querySelector<HTMLButtonElement>("#account-btn");
  const label = document.querySelector<HTMLElement>("#account-email");
  const twofa = document.querySelector<HTMLButtonElement>("#account-2fa");
  const signOut = document.querySelector<HTMLButtonElement>("#account-signout");
  const signIn = document.querySelector<HTMLButtonElement>("#account-signin");
  if (!btn) return;
  session.signedIn = state.signedIn;
  btn.hidden = false;
  if (label) label.textContent = state.signedIn ? (state.email ?? "Signed in") : "No account";
  btn.setAttribute(
    "aria-label",
    state.signedIn ? `Account: ${state.email ?? "signed in"}` : "Account: not signed in",
  );
  if (twofa) {
    twofa.hidden = !state.signedIn;
    twofa.textContent = state.twoFactorEnabled ? "Two-factor: on — manage" : "Set up two-factor";
  }
  if (signOut) signOut.hidden = !state.signedIn;
  if (signIn) signIn.hidden = state.signedIn;
}

/** Ask the service who is signed in and reflect it in the header. */
export async function refreshAccount(): Promise<AccountState> {
  let state: AccountState = { signedIn: false };
  if (cloud) {
    try {
      state = await cloud.status();
    } catch {
      state = { signedIn: false };
    }
  }
  renderAccount(state);
  return state;
}

/** Sign out, after the guard and a confirmation. */
async function signOut(): Promise<void> {
  if (!cloud) return;
  if (!(await canLeave())) return;
  const dialog = document.querySelector<HTMLDialogElement>("#signout-dialog");
  if (!dialog) return;
  dialog.returnValue = "cancel";
  dialog.showModal();
  dialog.addEventListener(
    "close",
    () => {
      if (dialog.returnValue !== "confirm") return;
      void (async () => {
        await cloud.signOut();
        setAccountSkipped(false);
        renderAccount({ signedIn: false });
        location.hash = "welcome";
      })();
    },
    { once: true },
  );
}

document.querySelector<HTMLButtonElement>("#account-signout")?.addEventListener("click", () => {
  closeMenu();
  void signOut();
});

document.querySelector<HTMLButtonElement>("#account-signin")?.addEventListener("click", () => {
  closeMenu();
  void (async () => {
    if (!(await canLeave())) return;
    location.hash = "welcome";
  })();
});

// The brand is the way back to the device picker from anywhere.
document.querySelector<HTMLButtonElement>("#brand-home")?.addEventListener("click", () => {
  void (async () => {
    if (!(await canLeave())) return;
    location.hash = "platform";
  })();
});

// Any choice in the menu closes it.
document.querySelector<HTMLElement>("#account-menu")?.addEventListener("click", (event) => {
  if ((event.target as HTMLElement).closest("button")) closeMenu();
});
