import QRCode from "qrcode";
import { registerRoute } from "../../lib/router";
import { setAccountSkipped } from "../../lib/session";
import { refreshAccount } from "./account-menu";
import {
  clearMessage,
  cloud as cloudHandle,
  copyToClipboard,
  fieldError,
  isPending,
  secretFromTotpUri,
  setMessage,
  withPending,
} from "./shared";
import { afterSignIn } from "./synckey";
import { welcomeNotice } from "./welcome";

// Re-bind to a module const so `if (!cloud) return` narrows into the nested
// callbacks (an imported binding doesn't narrow across closures).
const cloud = cloudHandle;

const q = <T extends HTMLElement>(selector: string): T | null =>
  document.querySelector<T>(selector);

// ── Sign-in challenge ────────────────────────────────────────────────────────
// Either a code from the authenticator app or, when that is lost, one of the
// backup codes issued at setup.
let useBackupCode = false;

function applyChallengeMode(): void {
  const code = q<HTMLInputElement>("#twofa-code");
  const label = q<HTMLElement>("#twofa-code-label");
  const sub = q<HTMLElement>("#twofa-sub");
  const title = q<HTMLElement>("#twofa-title");
  const toggle = q<HTMLButtonElement>("#twofa-mode-toggle");
  fieldError("twofa-code", null);
  clearMessage("twofa");
  if (title) title.textContent = useBackupCode ? "Backup code" : "Two-factor code";
  if (sub) {
    sub.textContent = useBackupCode
      ? "Enter one of the backup codes you saved when you set up two-factor. Each code works once."
      : "Enter the 6-digit code from your authenticator app.";
  }
  if (label) label.textContent = useBackupCode ? "Backup code" : "Authenticator code";
  if (toggle) {
    toggle.textContent = useBackupCode ? "Use my authenticator app" : "Use a backup code";
  }
  if (code) {
    code.value = "";
    code.inputMode = useBackupCode ? "text" : "numeric";
    code.autocomplete = useBackupCode ? "off" : "one-time-code";
    if (useBackupCode) code.removeAttribute("maxlength");
    else code.maxLength = 6;
  }
}

registerRoute("twofa", () => {
  useBackupCode = false;
  applyChallengeMode();
});

q<HTMLButtonElement>("#twofa-mode-toggle")?.addEventListener("click", () => {
  useBackupCode = !useBackupCode;
  applyChallengeMode();
  q<HTMLInputElement>("#twofa-code")?.focus();
});

q<HTMLButtonElement>("#twofa-back")?.addEventListener("click", () => {
  location.hash = "welcome";
});

// Verify the code, then continue the normal post-sign-in flow.
q<HTMLFormElement>("#twofa-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  void (async () => {
    if (!cloud || isPending(form)) return;
    const input = q<HTMLInputElement>("#twofa-code");
    const code = input?.value.trim() ?? "";
    fieldError("twofa-code", null);
    clearMessage("twofa");
    if (!code) {
      fieldError(
        "twofa-code",
        useBackupCode ? "Enter one of your backup codes." : "Enter the 6-digit code from your app.",
      );
      input?.focus();
      return;
    }
    const r = await withPending(form, q<HTMLButtonElement>("#twofa-verify"), () =>
      useBackupCode ? cloud.verifyBackupCode(code) : cloud.verifyTotp(code),
    );
    if (r.ok) {
      setAccountSkipped(false);
      await afterSignIn();
      return;
    }
    if (r.expired) {
      // Nothing to verify against any more (the app was restarted, or the
      // sign-in timed out): start again from the sign-in screen, and say why.
      location.hash = "welcome";
      welcomeNotice("error", r.error ?? "That sign-in has expired. Sign in again.");
      return;
    }
    setMessage("twofa", "error", r.error ?? "That code didn't match. Try again.");
    input?.focus();
  })();
});

// ── Setup (enrol) and turn off, from the account menu ───────────────────────
type SetupStep = "pass" | "verify" | "codes" | "disable";
const STEPS: Record<SetupStep, string> = {
  pass: "#twofa-step-pass",
  verify: "#twofa-step-verify",
  codes: "#twofa-step-codes",
  disable: "#twofa-step-disable",
};
const TITLES: Record<SetupStep, [string, string]> = {
  pass: ["Set up two-factor", "Add an authenticator app as a second step when you sign in."],
  verify: [
    "Scan the code",
    "Scan this with your authenticator app, then enter the code it shows to confirm.",
  ],
  codes: [
    "Save your backup codes",
    "Two-factor is on. Each of these codes signs you in once if you lose your authenticator. They are shown only once: save them somewhere safe.",
  ],
  disable: [
    "Turn off two-factor",
    "Enter your account password to turn it off. After that, signing in needs only your password.",
  ],
};

/** True once the screen has been opened in a mode (not just reached by reload). */
let setupOpened = false;
/** The password typed to start enrolment, held only so Cancel can undo it. */
let enrolPassword = "";

function showStep(step: SetupStep): void {
  for (const [name, selector] of Object.entries(STEPS)) {
    q<HTMLElement>(selector)?.toggleAttribute("hidden", name !== step);
    clearMessage(selector.slice(1));
  }
  const [title, sub] = TITLES[step];
  const titleEl = q<HTMLElement>("#twofasetup-title");
  const subEl = q<HTMLElement>("#twofasetup-sub");
  if (titleEl) titleEl.textContent = title;
  if (subEl) subEl.textContent = sub;
}

function resetSetup(enabled: boolean): void {
  setupOpened = true;
  enrolPassword = "";
  for (const id of ["twofa-pass", "twofa-confirm-code", "twofa-disable-pass"]) {
    const input = q<HTMLInputElement>(`#${id}`);
    if (input) input.value = "";
    fieldError(id, null);
  }
  for (const id of ["#twofa-secret", "#twofa-backup"]) {
    const node = q<HTMLElement>(id);
    if (node) node.textContent = "";
  }
  q<HTMLImageElement>("#twofa-qr")?.removeAttribute("src");
  showStep(enabled ? "disable" : "pass");
}

/** Open the screen in the right mode for the account: enrol, or turn off. */
async function openTwofaSetup(): Promise<void> {
  if (!cloud) return;
  const status = await cloud.status();
  if (!status.signedIn) {
    location.hash = "welcome";
    return;
  }
  resetSetup(!!status.twoFactorEnabled);
  location.hash = "twofasetup";
}

q<HTMLButtonElement>("#account-2fa")?.addEventListener("click", () => void openTwofaSetup());

// Reached by a reload, the screen has no mode: work it out rather than guess.
registerRoute("twofasetup", () => {
  if (!setupOpened) void openTwofaSetup();
});

function leaveSetup(): void {
  setupOpened = false;
  enrolPassword = "";
  location.hash = "platform";
}

// Enrol step 1: password → the QR code and its text key.
q<HTMLFormElement>("#twofa-step-pass")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  void (async () => {
    if (!cloud || isPending(form)) return;
    const input = q<HTMLInputElement>("#twofa-pass");
    const password = input?.value ?? "";
    fieldError("twofa-pass", null);
    clearMessage("twofa-step-pass");
    if (!password) {
      fieldError("twofa-pass", "Enter your account password.");
      input?.focus();
      return;
    }
    const r = await withPending(form, q<HTMLButtonElement>("#twofa-enable"), () =>
      cloud.enable2FA(password),
    );
    if (!r.ok || !r.totpURI) {
      setMessage(
        "twofa-step-pass",
        "error",
        r.error ?? "Couldn't start two-factor setup. Check your password and try again.",
      );
      return;
    }
    enrolPassword = password;
    const img = q<HTMLImageElement>("#twofa-qr");
    if (img) img.src = await QRCode.toDataURL(r.totpURI, { margin: 1, width: 200 });
    const secret = q<HTMLElement>("#twofa-secret");
    if (secret) secret.textContent = secretFromTotpUri(r.totpURI);
    const codes = q<HTMLElement>("#twofa-backup");
    if (codes) codes.textContent = (r.backupCodes ?? []).join("  ");
    showStep("verify");
    q<HTMLInputElement>("#twofa-confirm-code")?.focus();
  })();
});

// Enrol step 2: confirm a code → two-factor is on → show the backup codes.
q<HTMLFormElement>("#twofa-step-verify")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  void (async () => {
    if (!cloud || isPending(form)) return;
    const input = q<HTMLInputElement>("#twofa-confirm-code");
    const code = input?.value.trim() ?? "";
    fieldError("twofa-confirm-code", null);
    clearMessage("twofa-step-verify");
    if (!code) {
      fieldError("twofa-confirm-code", "Enter the 6-digit code from your app.");
      input?.focus();
      return;
    }
    const r = await withPending(form, q<HTMLButtonElement>("#twofa-confirm"), () =>
      cloud.verify2FASetup(code),
    );
    if (!r.ok) {
      setMessage(
        "twofa-step-verify",
        "error",
        r.error ?? "That code didn't match. Try the next one your app shows.",
      );
      input?.focus();
      return;
    }
    enrolPassword = "";
    await refreshAccount();
    showStep("codes");
    q<HTMLButtonElement>("#twofa-codes-done")?.focus();
  })();
});

// Cancel during enrolment abandons it: the half-made secret is removed from
// the account, so a later attempt starts clean.
q<HTMLButtonElement>("#twofa-abandon")?.addEventListener("click", (e) => {
  const form = q<HTMLElement>("#twofa-step-verify");
  void (async () => {
    if (!cloud || isPending(form)) return;
    const r = await withPending(form, e.currentTarget as HTMLButtonElement, () =>
      cloud.disable2FA(enrolPassword),
    );
    if (!r.ok) {
      setMessage(
        "twofa-step-verify",
        "error",
        r.error ?? "Couldn't cancel setup. Check your connection and try again.",
      );
      return;
    }
    await refreshAccount();
    leaveSetup();
  })();
});

q<HTMLButtonElement>("#twofa-secret-copy")?.addEventListener("click", (e) => {
  const key = (q<HTMLElement>("#twofa-secret")?.textContent ?? "").replace(/\s+/g, "");
  void copyToClipboard(key, e.currentTarget as HTMLButtonElement, "twofa-step-verify");
});

q<HTMLButtonElement>("#twofa-backup-copy")?.addEventListener("click", (e) => {
  const codes = q<HTMLElement>("#twofa-backup")?.textContent ?? "";
  void copyToClipboard(codes, e.currentTarget as HTMLButtonElement, "twofa-step-codes");
});

q<HTMLButtonElement>("#twofa-codes-done")?.addEventListener("click", leaveSetup);
q<HTMLButtonElement>("#twofa-pass-cancel")?.addEventListener("click", leaveSetup);
q<HTMLButtonElement>("#twofa-disable-cancel")?.addEventListener("click", leaveSetup);

// Turn off.
q<HTMLFormElement>("#twofa-step-disable")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  void (async () => {
    if (!cloud || isPending(form)) return;
    const input = q<HTMLInputElement>("#twofa-disable-pass");
    const password = input?.value ?? "";
    fieldError("twofa-disable-pass", null);
    clearMessage("twofa-step-disable");
    if (!password) {
      fieldError("twofa-disable-pass", "Enter your account password.");
      input?.focus();
      return;
    }
    const r = await withPending(form, q<HTMLButtonElement>("#twofa-disable"), () =>
      cloud.disable2FA(password),
    );
    if (!r.ok) {
      setMessage(
        "twofa-step-disable",
        "error",
        r.error ?? "Couldn't turn off two-factor. Check your password and try again.",
      );
      return;
    }
    await refreshAccount();
    leaveSetup();
  })();
});
