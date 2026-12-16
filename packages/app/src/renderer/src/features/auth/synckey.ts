import { thisComputer } from "../../lib/host";
import { registerRoute } from "../../lib/router";
import wordlistRaw from "../../wordlist.txt?raw";
import { canLeave, refreshAccount, refreshSync, renderSync } from "./account-menu";
import {
  clearMessage,
  cloud,
  copyToClipboard,
  fieldError,
  isPending,
  setMessage,
  withPending,
} from "./shared";

// EFF diceware wordlist (7776 words) for generating real word-passphrases.
const WORDLIST = wordlistRaw
  .split("\n")
  .map((w) => w.trim())
  .filter(Boolean);

// ── Sync-key step (passphrase setup / unlock / recovery) ─────────────────────
// "check" is the state where we couldn't find out whether a passphrase exists:
// it offers Retry, never Unlock or Setup, because either would be a guess.
type SyncMode = "setup" | "unlock" | "recovery" | "reset" | "check";
let syncMode: SyncMode = "setup";
let setupOwn = false; // setup sub-mode: false = generated, true = the user's own
let generatedPass = "";
let configured = false; // false until afterSignIn has chosen a mode for the screen

function syncEl<T extends HTMLElement>(id: string): T | null {
  return document.querySelector<T>(id);
}

function clearSyncErrors(): void {
  clearMessage("synckey");
  fieldError("synckey-pass", null);
  fieldError("synckey-confirm", null);
}

/** A diceware passphrase: 6 random words from the EFF list (~77 bits). */
function genPassphrase(): string {
  const rand = crypto.getRandomValues(new Uint32Array(6));
  return Array.from(rand, (r) => WORDLIST[r % WORDLIST.length] ?? "").join(" ");
}

/** Within setup, switch between a generated passphrase and the user's own. */
function applySetupSubmode(): void {
  const pass = syncEl<HTMLInputElement>("#synckey-pass");
  const confirm = syncEl<HTMLInputElement>("#synckey-confirm");
  const confirmField = syncEl<HTMLElement>("#synckey-confirm-field");
  const genActions = syncEl<HTMLElement>("#synckey-gen-actions");
  const ownToggle = syncEl<HTMLButtonElement>("#synckey-own-toggle");
  clearSyncErrors();
  if (!setupOwn) {
    if (!generatedPass) generatedPass = genPassphrase();
    if (pass) {
      pass.readOnly = true;
      pass.type = "text";
      pass.value = generatedPass;
      pass.placeholder = "";
    }
    confirmField?.setAttribute("hidden", "");
    genActions?.removeAttribute("hidden");
    if (ownToggle) ownToggle.textContent = "Set my own passphrase instead";
  } else {
    if (pass) {
      pass.readOnly = false;
      pass.type = "password";
      pass.value = "";
      pass.placeholder = "At least 8 characters";
    }
    if (confirm) confirm.value = "";
    confirmField?.removeAttribute("hidden");
    genActions?.setAttribute("hidden", "");
    if (ownToggle) ownToggle.textContent = "Use a generated passphrase instead";
  }
}

/**
 * After sign-in, route to set/unlock the sync key, or straight in if ready.
 * `stillWanted` lets a caller that stopped waiting (Continue offline at launch)
 * keep a late answer from moving the screen.
 */
export async function afterSignIn(stillWanted: () => boolean = () => true): Promise<void> {
  if (!cloud) {
    location.hash = "platform";
    return;
  }
  void refreshAccount();
  const ks = await cloud.keyStatus();
  renderSync(ks);
  if (!stillWanted()) return;
  // A key saved on this PC that could not be checked yet (the service did not
  // answer) needs nothing typed: carry on, and sync starts once it is checked.
  if (!ks.signedIn || ks.unlocked || (ks.checkFailed && ks.keySaved)) {
    if (ks.unlocked) void cloud.syncNow(); // sync on entry when already unlocked
    location.hash = "platform";
    return;
  }
  if (ks.checkFailed) {
    configureSyncKey("check", ks.error);
  } else {
    configureSyncKey(ks.hasServerKey ? "unlock" : "setup");
  }
  location.hash = "synckey";
}

function configureSyncKey(mode: SyncMode, detail?: string): void {
  syncMode = mode;
  configured = true;
  const title = syncEl<HTMLElement>("#synckey-title");
  const sub = syncEl<HTMLElement>("#synckey-sub");
  const pass = syncEl<HTMLInputElement>("#synckey-pass");
  const passLabel = syncEl<HTMLElement>("#synckey-pass-label");
  const submit = syncEl<HTMLButtonElement>("#synckey-submit");
  const ownToggle = syncEl<HTMLButtonElement>("#synckey-own-toggle");
  const recToggle = syncEl<HTMLButtonElement>("#synckey-recovery-toggle");
  const genActions = syncEl<HTMLElement>("#synckey-gen-actions");
  syncEl<HTMLElement>("#synckey-form")?.toggleAttribute("hidden", mode === "check");
  syncEl<HTMLElement>("#synckey-check")?.toggleAttribute("hidden", mode !== "check");
  syncEl<HTMLElement>("#synckey-recovery")?.setAttribute("hidden", "");
  sub?.removeAttribute("hidden");
  clearSyncErrors();
  clearMessage("synckey-check");
  clearMessage("synckey-recovery");

  if (mode === "check") {
    if (title) title.textContent = "Couldn't check your sync passphrase";
    if (sub) {
      sub.textContent =
        detail ??
        "bootible couldn't reach its service to see whether this account has a sync passphrase. Try again, or carry on without sync for now.";
    }
    return;
  }

  if (passLabel) passLabel.textContent = mode === "recovery" ? "Recovery code" : "Sync passphrase";

  if (mode === "setup" || mode === "reset") {
    if (title) {
      title.textContent = mode === "reset" ? "Set a new passphrase" : "Set a sync passphrase";
    }
    if (sub) {
      sub.textContent =
        mode === "reset"
          ? "Recovered. Choose a new passphrase to lock your synced secrets. Your recovery code stays the same."
          : `This encrypts your saved secrets before they leave ${thisComputer()}. We can't see it or reset it. Save it in your password manager; you'll also get a one-time recovery code.`;
    }
    if (submit) submit.textContent = mode === "reset" ? "Set new passphrase" : "Set passphrase";
    ownToggle?.removeAttribute("hidden");
    recToggle?.setAttribute("hidden", "");
    setupOwn = false;
    generatedPass = genPassphrase();
    applySetupSubmode();
    return;
  }

  // unlock / recovery — a single editable field, no generated controls.
  genActions?.setAttribute("hidden", "");
  ownToggle?.setAttribute("hidden", "");
  syncEl<HTMLElement>("#synckey-confirm-field")?.setAttribute("hidden", "");
  if (pass) {
    pass.readOnly = false;
    pass.type = "password";
    pass.value = "";
  }
  recToggle?.removeAttribute("hidden");
  if (mode === "unlock") {
    if (title) title.textContent = "Unlock your synced secrets";
    if (sub)
      sub.textContent = `Enter your sync passphrase to decrypt your secrets on ${thisComputer()}.`;
    if (pass) pass.placeholder = "";
    if (submit) submit.textContent = "Unlock";
    if (recToggle) recToggle.textContent = "Use a recovery code instead";
  } else {
    if (title) title.textContent = "Enter your recovery code";
    if (sub) sub.textContent = "Use the one-time recovery code you saved when you set up sync.";
    if (pass) pass.placeholder = "xxxx-xxxx-xxxx-xxxx";
    if (submit) submit.textContent = "Unlock with code";
    if (recToggle) recToggle.textContent = "Use my passphrase instead";
  }
}

async function submitSyncKey(): Promise<void> {
  if (!cloud) return;
  const passInput = syncEl<HTMLInputElement>("#synckey-pass");
  const pass = passInput?.value.trim() ?? "";
  clearSyncErrors();
  if (syncMode === "setup" || syncMode === "reset") {
    if (setupOwn) {
      const confirmInput = syncEl<HTMLInputElement>("#synckey-confirm");
      if (pass.length < 8) {
        fieldError("synckey-pass", "Use a passphrase of at least 8 characters.");
        passInput?.focus();
        return;
      }
      if (pass !== (confirmInput?.value.trim() ?? "")) {
        fieldError("synckey-confirm", "The two passphrases don't match. Type it again.");
        confirmInput?.focus();
        return;
      }
    }
    const r = syncMode === "reset" ? await cloud.resetPassphrase(pass) : await cloud.setupKey(pass);
    if (!r.ok) {
      setMessage("synckey", "error", r.error ?? "Couldn't set the passphrase. Try again.");
      return;
    }
    void refreshSync();
    if (syncMode === "reset") {
      location.hash = "platform"; // recovery code unchanged — straight in
      return;
    }
    // Setup: reveal the recovery code; the user continues from there.
    const code = syncEl<HTMLElement>("#recovery-code");
    if (code) code.textContent = (r as { recoveryCode?: string }).recoveryCode ?? "";
    syncEl<HTMLElement>("#synckey-form")?.setAttribute("hidden", "");
    syncEl<HTMLElement>("#synckey-recovery")?.removeAttribute("hidden");
    const title = syncEl<HTMLElement>("#synckey-title");
    if (title) title.textContent = "Save your recovery code";
    syncEl<HTMLElement>("#synckey-sub")?.setAttribute("hidden", "");
    syncEl<HTMLButtonElement>("#synckey-done")?.focus();
    return;
  }
  if (!pass) {
    fieldError(
      "synckey-pass",
      syncMode === "recovery" ? "Enter your recovery code." : "Enter your sync passphrase.",
    );
    passInput?.focus();
    return;
  }
  const r = syncMode === "recovery" ? await cloud.unlockRecovery(pass) : await cloud.unlock(pass);
  if (!r.ok) {
    const text = r.error ?? "That didn't unlock it. Check it and try again.";
    // What was typed is wrong: say so under the field, where it is fixed. Anything
    // else (the service did not answer) is about the whole form.
    if (r.mismatch) {
      fieldError("synckey-pass", text);
      passInput?.focus();
      passInput?.select();
    } else {
      setMessage("synckey", "error", text);
    }
    return;
  }
  void refreshSync();
  // Recovered → make them set a fresh passphrase; a plain unlock goes straight in.
  if (syncMode === "recovery") configureSyncKey("reset");
  else location.hash = "platform";
}

/** The account menu's sync item: open this screen in the mode the account
 *  needs. Unlike afterSignIn it never moves the person when there is nothing to do. */
async function openFromMenu(): Promise<void> {
  if (!cloud || !(await canLeave())) return;
  const ks = await cloud.keyStatus();
  renderSync(ks);
  if (!ks.signedIn || ks.unlocked) return;
  if (ks.checkFailed) configureSyncKey("check", ks.error);
  else configureSyncKey(ks.hasServerKey ? "unlock" : "setup");
  location.hash = "synckey";
}

syncEl<HTMLButtonElement>("#account-sync")?.addEventListener("click", () => void openFromMenu());

// Reached by a reload, the screen has no mode yet: ask the service which one
// applies (or leave, when nobody is signed in) rather than showing a guess.
registerRoute("synckey", () => {
  if (!configured) void afterSignIn();
});

// A real form: Enter in either field submits it, once.
syncEl<HTMLFormElement>("#synckey-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  if (isPending(form)) return;
  void withPending(form, syncEl<HTMLButtonElement>("#synckey-submit"), submitSyncKey);
});

function leaveSyncKey(): void {
  syncEl<HTMLElement>("#synckey-sub")?.removeAttribute("hidden");
  location.hash = "platform";
}

syncEl<HTMLButtonElement>("#synckey-done")?.addEventListener("click", leaveSyncKey);
syncEl<HTMLButtonElement>("#synckey-later")?.addEventListener("click", leaveSyncKey);
syncEl<HTMLButtonElement>("#synckey-check-skip")?.addEventListener("click", leaveSyncKey);
syncEl<HTMLButtonElement>("#synckey-retry")?.addEventListener("click", (e) => {
  void withPending(
    syncEl<HTMLElement>("#synckey-check"),
    e.currentTarget as HTMLButtonElement,
    afterSignIn,
  );
});
syncEl<HTMLButtonElement>("#synckey-recovery-toggle")?.addEventListener("click", () =>
  configureSyncKey(syncMode === "recovery" ? "unlock" : "recovery"),
);
syncEl<HTMLButtonElement>("#synckey-own-toggle")?.addEventListener("click", () => {
  setupOwn = !setupOwn;
  applySetupSubmode();
});
syncEl<HTMLButtonElement>("#synckey-regen")?.addEventListener("click", () => {
  generatedPass = genPassphrase();
  const pass = syncEl<HTMLInputElement>("#synckey-pass");
  if (pass) pass.value = generatedPass;
});
syncEl<HTMLButtonElement>("#synckey-copy")?.addEventListener("click", (e) => {
  void copyToClipboard(generatedPass, e.currentTarget as HTMLButtonElement, "synckey");
});
syncEl<HTMLButtonElement>("#recovery-copy")?.addEventListener("click", (e) => {
  const code = syncEl<HTMLElement>("#recovery-code")?.textContent ?? "";
  void copyToClipboard(code, e.currentTarget as HTMLButtonElement, "synckey-recovery");
});
