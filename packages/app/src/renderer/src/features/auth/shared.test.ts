// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  copyToClipboard,
  fieldError,
  isPending,
  secretFromTotpUri,
  setMessage,
  withPending,
} from "./shared";

beforeEach(() => {
  document.body.dataset.view = "welcome";
  document.body.innerHTML = `
    <main class="view" data-view="welcome">
      <fieldset id="fields">
        <form id="form">
          <label for="email">Email</label>
          <input id="email" aria-describedby="email-error" />
          <p id="email-error" hidden></p>
          <button id="submit" type="submit">Sign in</button>
          <button id="signup" type="button">Create account</button>
          <button id="off" type="button" disabled>Unavailable</button>
        </form>
        <button id="social" type="button">Google</button>
        <button id="skip" type="button" data-cancel>Cancel</button>
      </fieldset>
      <p id="welcome-error" role="alert" hidden></p>
      <p id="welcome-status" role="status" hidden></p>
    </main>`;
});

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

describe("withPending", () => {
  it("disables every control while pending, so nothing can submit twice", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fields = byId("fields");
    const submit = byId<HTMLButtonElement>("submit");
    const run = withPending(fields, submit, () => gate);

    expect(isPending(fields)).toBe(true);
    for (const id of ["email", "submit", "signup", "social", "skip"]) {
      expect(byId<HTMLButtonElement>(id).disabled).toBe(true);
    }
    expect(submit.classList.contains("busy")).toBe(true);

    release();
    await run;
    expect(isPending(fields)).toBe(false);
    for (const id of ["email", "submit", "signup", "social", "skip"]) {
      expect(byId<HTMLButtonElement>(id).disabled).toBe(false);
    }
    expect(submit.classList.contains("busy")).toBe(false);
  });

  it("leaves a control that was already disabled as it was", async () => {
    await withPending(byId("fields"), byId<HTMLButtonElement>("submit"), async () => {});
    expect(byId<HTMLButtonElement>("off").disabled).toBe(true);
  });

  it("unlocks again when the action throws", async () => {
    const fields = byId("fields");
    await expect(
      withPending(fields, null, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(isPending(fields)).toBe(false);
    expect(byId<HTMLButtonElement>("submit").disabled).toBe(false);
  });

  it("returns focus to the button that started it", async () => {
    const submit = byId<HTMLButtonElement>("submit");
    submit.focus();
    await withPending(byId("fields"), submit, async () => {
      submit.blur();
    });
    expect(document.activeElement).toBe(submit);
  });
});

describe("setMessage", () => {
  it("shows a failure as the alert and hides the status", () => {
    setMessage("welcome", "error", "Invalid email or password");
    expect(byId("welcome-error").hidden).toBe(false);
    expect(byId("welcome-error").textContent).toBe("Invalid email or password");
    expect(byId("welcome-status").hidden).toBe(true);
  });

  it("shows good news as a status, never in the alert", () => {
    setMessage("welcome", "error", "old");
    setMessage("welcome", "status", "Reset link sent to me@example.com. Check your inbox.");
    expect(byId("welcome-status").hidden).toBe(false);
    expect(byId("welcome-status").getAttribute("role")).toBe("status");
    expect(byId("welcome-error").hidden).toBe(true);
    expect(byId("welcome-error").textContent).toBe("");
  });

  it("clears both with null", () => {
    setMessage("welcome", "status", "Sent.");
    setMessage("welcome", "error", null);
    expect(byId("welcome-error").hidden).toBe(true);
    expect(byId("welcome-status").hidden).toBe(true);
  });
});

describe("fieldError", () => {
  it("links the error to its input and marks it invalid", () => {
    fieldError("email", "Enter your email address.");
    const input = byId("email");
    const error = byId("email-error");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe("Enter your email address.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toContain(error.id);
  });

  it("clears the error and the invalid state", () => {
    fieldError("email", "Enter your email address.");
    fieldError("email", null);
    expect(byId("email-error").hidden).toBe(true);
    expect(byId("email").hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("copyToClipboard", () => {
  it("reports a failure on the screen the user is on", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    await copyToClipboard("secret", byId<HTMLButtonElement>("signup"), "welcome");
    expect(byId("welcome-error").hidden).toBe(false);
    expect(byId("welcome-error").textContent).toMatch(/Couldn't copy/);
  });

  it("confirms on the button when it works", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const btn = byId<HTMLButtonElement>("signup");
    await copyToClipboard("secret", btn, "welcome");
    expect(writeText).toHaveBeenCalledWith("secret");
    expect(btn.textContent).toBe("Copied");
    expect(byId("welcome-error").hidden).toBe(true);
  });
});

describe("Escape", () => {
  it("presses the screen's visible Cancel", () => {
    const cancel = vi.fn();
    byId("skip").addEventListener("click", cancel);
    byId("email").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("ignores a Cancel that is hidden or belongs to another screen", () => {
    const cancel = vi.fn();
    byId("skip").addEventListener("click", cancel);
    byId("fields").hidden = true;
    byId("email").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    byId("fields").hidden = false;
    document.body.dataset.view = "platform";
    byId("email").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe("secretFromTotpUri", () => {
  it("pulls the key out of the otpauth URI, grouped for typing", () => {
    const uri = "otpauth://totp/bootible:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=bootible";
    expect(secretFromTotpUri(uri)).toBe("JBSW Y3DP EHPK 3PXP");
  });

  it("returns nothing for a URI without one", () => {
    expect(secretFromTotpUri("otpauth://totp/x")).toBe("");
    expect(secretFromTotpUri("nonsense")).toBe("");
  });
});
