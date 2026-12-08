// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { currentAdapter } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { session } from "../../lib/session";
import { surface } from "../../lib/surface";
import "./adapter";

const reach = () => {
  const adapter = currentAdapter();
  if (!adapter) throw new Error("no Windows adapter");
  return adapter.reach();
};

describe("what the Windows adapter knows about reaching the device", () => {
  const before = { ...rog };
  beforeEach(() => {
    session.deviceOs = "windows";
    surface.web = false;
    rog.selectedBaseId = "";
    rog.accountMode = "local";
    rog.acctUser = "gavin";
    rog.msEmail = "";
  });
  afterEach(() => {
    Object.assign(rog, before);
    session.deviceOs = "";
  });

  it("a clean install with a local account: the name bootible creates, and no email asked", () => {
    const r = reach();
    expect(r.user).toBe("gavin");
    expect(r.userSource).toBeUndefined();
  });

  it("Full ROG, stripped: not the clean install's name, and the email is asked for", () => {
    rog.selectedBaseId = "full-rog";
    const r = reach();
    expect(r.user).toBe("");
    expect(r.userSource?.label).toBe("Microsoft account email");
    expect(r.userSource?.suggest("doc.johnson@live.com")).toBe("docjo");
  });

  it("a clean install with a Microsoft account: the email is asked for", () => {
    rog.accountMode = "microsoft";
    const r = reach();
    expect(r.user).toBe("");
    expect(r.userSource).toBeDefined();
  });

  it("keeps the email for this run of the app, to fill the field in next time", () => {
    rog.selectedBaseId = "full-rog";
    reach().userSource?.set("doc.johnson@live.com");
    expect(rog.msEmail).toBe("doc.johnson@live.com");
    expect(reach().userSource?.value).toBe("doc.johnson@live.com");
  });
});
