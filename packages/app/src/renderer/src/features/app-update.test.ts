// @vitest-environment jsdom
import type { AppUpdateRestartResult, AppUpdateState } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppUpdateApi, appUpdateView, watchAppUpdate } from "./app-update";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => {
  document.body.replaceChildren();
});

const ready: AppUpdateState = { status: "ready", version: "2.1.0", busy: false };

function mount(
  first: AppUpdateState,
  restart: AppUpdateRestartResult = { ok: true },
): { host: HTMLElement; api: AppUpdateApi; push: (state: AppUpdateState) => void } {
  const host = document.createElement("div");
  host.hidden = true;
  document.body.append(host);
  let listener: (state: AppUpdateState) => void = () => {};
  const api: AppUpdateApi = {
    appUpdate: vi.fn(async () => first),
    onAppUpdate: vi.fn((cb) => {
      listener = cb;
      return () => {};
    }),
    restartToUpdate: vi.fn(async () => restart),
  };
  watchAppUpdate(host, api);
  return { host, api, push: (state) => listener(state) };
}

const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("button");

describe("appUpdateView", () => {
  it("shows nothing while there is no update", () => {
    expect(appUpdateView({ status: "none" })).toBeNull();
  });

  it("says the update is ready in plain words, and offers the restart", () => {
    expect(appUpdateView(ready)).toEqual({
      text: "bootible 2.1.0 is ready. Restart to update.",
      restart: true,
    });
  });

  it("offers no restart while a job runs", () => {
    const view = appUpdateView({ ...ready, busy: true });
    expect(view?.restart).toBe(false);
    expect(view?.text).toContain("once the current job has finished");
  });
});

describe("watchAppUpdate", () => {
  it("stays hidden while there is no update", async () => {
    const { host } = mount({ status: "none" });
    await flush();
    expect(host.hidden).toBe(true);
    expect(host.childElementCount).toBe(0);
  });

  it("is a polite status region with a Restart to update button", async () => {
    const { host } = mount(ready);
    await flush();
    expect(host.hidden).toBe(false);
    expect(host.getAttribute("role")).toBe("status");
    expect(host.getAttribute("aria-live")).toBe("polite");
    expect(host.textContent).toContain("bootible 2.1.0 is ready. Restart to update.");
    expect(button(host)?.textContent).toBe("Restart to update");
    expect(button(host)?.type).toBe("button");
  });

  it("appears when the download finishes", async () => {
    const { host, push } = mount({ status: "none" });
    await flush();
    push(ready);
    expect(host.hidden).toBe(false);
    expect(button(host)).not.toBeNull();
  });

  it("removes the button while a job runs, and brings it back after", async () => {
    const { host, push } = mount(ready);
    await flush();
    push({ ...ready, busy: true });
    expect(button(host)).toBeNull();
    expect(host.hidden).toBe(false);
    push(ready);
    expect(button(host)).not.toBeNull();
  });

  it("restarts when pressed", async () => {
    const { host, api } = mount(ready);
    await flush();
    button(host)?.click();
    expect(api.restartToUpdate).toHaveBeenCalledOnce();
    expect(button(host)?.disabled).toBe(true);
  });

  it("lets the button be pressed again when the restart is refused", async () => {
    const { host } = mount(ready, { ok: false, reason: "Something is still running." });
    await flush();
    button(host)?.click();
    await flush();
    expect(button(host)?.disabled).toBe(false);
  });

  it("keeps focus on the button when the bar is redrawn", async () => {
    const { host, push } = mount(ready);
    await flush();
    button(host)?.focus();
    push({ ...ready, version: "2.1.1" });
    expect(document.activeElement).toBe(button(host));
  });

  it("does not let a late first answer undo a newer change", async () => {
    const { host, push } = mount({ status: "none" });
    push(ready);
    await flush();
    expect(host.hidden).toBe(false);
  });

  it("shows nothing when the state can't be read", async () => {
    const host = document.createElement("div");
    host.hidden = true;
    document.body.append(host);
    watchAppUpdate(host, {
      appUpdate: async () => {
        throw new Error("no handler");
      },
      onAppUpdate: () => () => {},
      restartToUpdate: async () => ({ ok: true }),
    });
    await flush();
    expect(host.hidden).toBe(true);
  });
});
