import { registerRoute } from "../../lib/router";
import { setAccountSkipped } from "../../lib/session";
import {
  clearMessage,
  cloud as cloudHandle,
  fieldError,
  isPending,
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
