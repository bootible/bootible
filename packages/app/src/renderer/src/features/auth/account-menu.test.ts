// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { session } from "../../lib/session";
import { canLeave, leaveBlocker, renderAccount } from "./account-menu";

beforeEach(() => {
  session.signedIn = false;
  document.body.dataset.view = "synckey";
  document.body.innerHTML = `
    <span id="shell-note" role="status"></span>
    <button id="account-btn" hidden><span id="account-email">Account</span></button>
    <div id="account-menu">
      <button id="account-2fa" hidden></button>
      <button id="account-signout" hidden>Sign out</button>
      <button id="account-signin" hidden>Sign in</button>
    </div>
    <main class="view" data-view="synckey">
      <div id="recovery" data-guard-leave="Save your recovery code first." hidden></div>
    </main>`;
  window.bootible = undefined;
});

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

describe("leaveBlocker", () => {
  it("allows leaving when nothing is running and no code is showing", () => {
    expect(leaveBlocker(null, [])).toBeNull();
  });

  it("names the running job", () => {
    expect(leaveBlocker(null, [{ label: "Writing the USB drive (SanDisk 32 GB)" }])).toBe(
      "Writing the USB drive (SanDisk 32 GB) is still running. Wait for it to finish, or cancel it, first.",
    );
  });

  it("counts several jobs", () => {
    expect(leaveBlocker(null, [{ label: "a" }, { label: "b" }])).toMatch(/^2 things are still/);
  });

  it("puts a one-time code ahead of a running job", () => {
    expect(leaveBlocker("Save your recovery code first.", [{ label: "a" }])).toBe(
      "Save your recovery code first.",
    );
  });
});

describe("renderAccount", () => {
  it("shows the email with two-factor and Sign out when signed in", () => {
    renderAccount({ signedIn: true, email: "me@example.com", twoFactorEnabled: false });
    expect(byId("account-btn").hidden).toBe(false);
    expect(byId("account-email").textContent).toBe("me@example.com");
    expect(byId("account-2fa").hidden).toBe(false);
    expect(byId("account-2fa").textContent).toBe("Set up two-factor");
    expect(byId("account-signout").hidden).toBe(false);
    expect(byId("account-signin").hidden).toBe(true);
    expect(session.signedIn).toBe(true);
  });

  it("says two-factor is on, as the way to manage it", () => {
    renderAccount({ signedIn: true, email: "me@example.com", twoFactorEnabled: true });
    expect(byId("account-2fa").textContent).toBe("Two-factor: on — manage");
  });

  it("offers Sign in, and nothing else, without an account", () => {
    renderAccount({ signedIn: false });
    expect(byId("account-btn").hidden).toBe(false);
    expect(byId("account-email").textContent).toBe("No account");
    expect(byId("account-signin").hidden).toBe(false);
    expect(byId("account-signout").hidden).toBe(true);
    expect(byId("account-2fa").hidden).toBe(true);
    expect(session.signedIn).toBe(false);
  });
});

describe("canLeave", () => {
  const withJobs = (jobs: { label: string }[]): void => {
    window.bootible = { activeJobs: async () => jobs } as unknown as typeof window.bootible;
  };

  it("lets the user go when nothing is in the way", async () => {
    withJobs([]);
    expect(await canLeave()).toBe(true);
    expect(byId("shell-note").textContent).toBe("");
  });

  it("refuses with the reason while a job is running", async () => {
    withJobs([{ label: "Writing the USB drive" }]);
    expect(await canLeave()).toBe(false);
    expect(byId("shell-note").textContent).toMatch(/^Writing the USB drive is still running/);
  });

  it("refuses while the one-time recovery code is on screen", async () => {
    withJobs([]);
    byId("recovery").hidden = false;
    expect(await canLeave()).toBe(false);
    expect(byId("shell-note").textContent).toBe("Save your recovery code first.");
  });

  it("ignores a code panel that is hidden or on another screen", async () => {
    withJobs([]);
    expect(await canLeave()).toBe(true);
    byId("recovery").hidden = false;
    document.body.dataset.view = "platform";
    expect(await canLeave()).toBe(true);
  });

  it("does not trap the user when the job check itself fails", async () => {
    window.bootible = {
      activeJobs: async () => {
        throw new Error("ipc gone");
      },
    } as unknown as typeof window.bootible;
    expect(await canLeave()).toBe(true);
  });
});
