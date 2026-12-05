import { el } from "../../lib/dom";
import { logoMap, logoTone } from "../../lib/logos";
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

// Re-bind to a module const so `if (!cloud) return` narrows into the nested
// callbacks — an imported binding is treated as live and doesn't narrow across
// closures the way a module-local const does.
const cloud = cloudHandle;

// Sign-in provider brand icons (full colour, on dark circular buttons).
const AUTH_LOGOS = logoMap(
  import.meta.glob("../../assets/logos/auth/*.svg", {
    eager: true,
    query: "?url",
    import: "default",
  }),
);

/** The address a verification email was sent to, kept for this window so
 *  "Resend email" still works after a reload. */
const VERIFY_EMAIL_KEY = "bootible.verifyEmail";

// ── Welcome / sign-in ───────────────────────────────────────────────────────

const fields = (): HTMLElement | null => document.querySelector<HTMLElement>("#welcome-fields");
const input = (id: string): HTMLInputElement | null =>
  document.querySelector<HTMLInputElement>(`#${id}`);

function clearWelcomeErrors(): void {
  clearMessage("welcome");
  fieldError("welcome-email", null);
  fieldError("welcome-pass", null);
}

/** Show a message on the welcome screen from another step (an expired
 *  two-factor sign-in, for one). */
export function welcomeNotice(kind: "error" | "status", text: string): void {
  setMessage("welcome", kind, text);
}

/** Check the email and password, marking each field that is wrong. Returns the
 *  values, or null with focus on the first bad field. */
function readCredentials(): { email: string; password: string } | null {
  const email = input("welcome-email")?.value.trim() ?? "";
  const password = input("welcome-pass")?.value ?? "";
  const emailOk = /^\S+@\S+\.\S+$/.test(email);
  const passOk = password.length >= 8;
  fieldError("welcome-email", emailOk ? null : "Enter your email address, like you@example.com.");
  fieldError("welcome-pass", passOk ? null : "Enter a password of at least 8 characters.");
  if (!emailOk) input("welcome-email")?.focus();
  else if (!passOk) input("welcome-pass")?.focus();
  return emailOk && passOk ? { email, password } : null;
}

async function doEmailAuth(mode: "signin" | "signup"): Promise<void> {
  if (!cloud || isPending(fields())) return;
  clearMessage("welcome");
  const creds = readCredentials();
  if (!creds) return;
  const btn = document.querySelector<HTMLButtonElement>(`[data-auth='${mode}']`);
  const r = await withPending(fields(), btn, () =>
    mode === "signup" ? cloud.signUpEmail(creds) : cloud.signInEmail(creds),
  );
  if (r.needsVerification) return showVerifyMail(creds.email); // blocked until verified
  if (!r.ok) {
    setMessage(
      "welcome",
      "error",
      r.error ?? "That didn't work. Check your details and try again.",
    );
    return;
  }
  if (mode === "signup") return showVerifyMail(creds.email); // new account must verify first
  if ((r as { twoFactor?: boolean }).twoFactor) {
    location.hash = "twofa"; // second factor required
    return;
  }
  setAccountSkipped(false);
  await afterSignIn();
}

document.querySelector<HTMLFormElement>("#welcome-email-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  void doEmailAuth("signin");
});
document
  .querySelector<HTMLButtonElement>("[data-auth='signup']")
  ?.addEventListener("click", () => void doEmailAuth("signup"));

// "Continue without an account" is remembered, so it isn't asked on every launch.
document.querySelector<HTMLButtonElement>("#welcome-skip")?.addEventListener("click", () => {
  setAccountSkipped(true);
  location.hash = "platform";
});

// Forgot password: email a reset link (completed on the Worker /reset-password page).
document.querySelector<HTMLButtonElement>("#forgot-pw")?.addEventListener("click", (e) => {
  void (async () => {
    if (!cloud || isPending(fields())) return;
    clearWelcomeErrors();
    const email = input("welcome-email")?.value.trim() ?? "";
    if (!email) {
      fieldError("welcome-email", "Enter your email address first, then choose Forgot password.");
      input("welcome-email")?.focus();
      return;
    }
    const r = await withPending(fields(), e.currentTarget as HTMLButtonElement, () =>
      cloud.requestPasswordReset(email),
    );
    if (r.ok) setMessage("welcome", "status", `Reset link sent to ${email}. Check your inbox.`);
    else {
      setMessage(
        "welcome",
        "error",
        r.error ?? "Couldn't send the reset email. Check the address and try again.",
      );
    }
  })();
});

// ── Social sign-in: finished in the system browser ──────────────────────────

/** Swap the form for the "finish in your browser" panel, or back. */
function showWaiting(providerName: string | null): void {
  const wait = document.querySelector<HTMLElement>("#welcome-wait");
  const form = fields();
  if (!wait || !form) return;
  const waiting = providerName !== null;
  form.hidden = waiting;
  wait.hidden = !waiting;
  if (!waiting) return;
  const name = document.querySelector<HTMLElement>("#welcome-wait-provider");
  if (name) name.textContent = `${providerName} sign-in`;
  document.querySelector<HTMLElement>("#welcome-wait-title")?.focus();
}

document.querySelector<HTMLButtonElement>("#welcome-wait-cancel")?.addEventListener("click", () => {
  // The pending signInSocial call resolves as cancelled and restores the form.
  void cloud?.cancelSocial();
});

for (const btn of document.querySelectorAll<HTMLButtonElement>(".provider-ico")) {
  const provider = btn.dataset.provider ?? "";
  const url = AUTH_LOGOS[provider];
  if (url) {
    const img = el("img", `provider-ico-img${logoTone(provider)}`) as HTMLImageElement;
    img.src = url;
    img.alt = "";
    btn.appendChild(img);
  } else {
    btn.textContent = btn.dataset.mono ?? provider.charAt(0).toUpperCase();
  }
  btn.addEventListener("click", () => {
    void (async () => {
      if (!cloud || isPending(fields())) return;
      clearWelcomeErrors();
      showWaiting(btn.dataset.name ?? "Your");
      // The whole form is locked while the browser round-trip is open; only the
      // waiting panel's Cancel (outside the fieldset) stays live.
      const r = await withPending(fields(), null, () => cloud.signInSocial(provider));
      showWaiting(null);
      if (r.ok) {
        setAccountSkipped(false);
        await afterSignIn();
        return;
      }
      btn.focus();
      if (!r.cancelled) {
        setMessage(
          "welcome",
          "error",
          r.error ?? "Sign-in didn't complete. Try again, or use another way to sign in.",
        );
      }
    })();
  });
}

// ── Check your email ─────────────────────────────────────────────────────────

function pendingVerifyEmail(): string {
  try {
    return sessionStorage.getItem(VERIFY_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function showVerifyMail(email: string): void {
  try {
    sessionStorage.setItem(VERIFY_EMAIL_KEY, email);
  } catch {
    // Storage unavailable: Resend works until the window reloads.
  }
  location.hash = "verifymail";
}

// Entering the screen (including after a reload) fills in the address from the
// stored value, so Resend always knows where to send.
registerRoute("verifymail", () => {
  const email = pendingVerifyEmail();
  const addr = document.querySelector<HTMLElement>("#verify-email-addr");
  if (addr) addr.textContent = email || "your email address";
  const resend = document.querySelector<HTMLButtonElement>("#verify-resend");
  if (resend) resend.hidden = !email;
  clearMessage("verify");
});

document.querySelector<HTMLButtonElement>("#verify-resend")?.addEventListener("click", (e) => {
  void (async () => {
    const email = pendingVerifyEmail();
    if (!cloud || !email) return;
    clearMessage("verify");
    const r = await withPending(
      document.querySelector<HTMLElement>("#verify-form"),
      e.currentTarget as HTMLButtonElement,
      () => cloud.resendVerification(email),
    );
    if (r.ok) setMessage("verify", "status", "Sent. Check your inbox.");
    else {
      setMessage(
        "verify",
        "error",
        r.error ?? "Couldn't resend the email. Wait a minute, then try again.",
      );
    }
  })();
});
document.querySelector<HTMLButtonElement>("#verify-back")?.addEventListener("click", () => {
  location.hash = "welcome";
});
