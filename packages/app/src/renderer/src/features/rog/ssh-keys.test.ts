// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rog } from "../../lib/rog-state";
import { prepareRogAccess, rogAccessSummary } from "./access";
import { rogProfile } from "./profile";
import { gatherUsbRequest } from "./request";
import { offeredKeys } from "./ssh-keys";

const key = (id: string, data: string, label: string) => ({
  id,
  label,
  type: "ssh-ed25519",
  publicKey: `ssh-ed25519 ${data} ${label}`,
});
const PC = [key("id_rsa.pub", "AAAApc", "sam@pc"), key("id_work.pub", "AAAAwork", "sam@work")];
// The same file name as one on the PC, and a different key.
const MAC = [key("id_rsa.pub", "AAAAmac", "sam@mac")];

/** Open the app on a computer with these keys, as a fresh start. */
function computer(keys: typeof PC): void {
  rog.sshHydrated = false;
  rog.hostSshKeys = [];
  rog.savedSshKeys = [];
  rog.sshKeyNames = [];
  rog.selectedKeyIds.clear();
  rog.pastedKeys = [];
  window.bootible = { getHostSshKeys: async () => keys } as unknown as typeof window.bootible;
}

beforeEach(() => computer(PC));
afterEach(() => computer([]));

/** Save a setup on the PC with every key ticked, as the app ticks them. */
async function savedOnPc() {
  await prepareRogAccess();
  return rogProfile.capture("Handheld");
}

describe("SSH keys in a setup", () => {
  it("puts the same keys on the handheld from another computer", async () => {
    const setup = await savedOnPc();
    computer(MAC);
    rogProfile.apply(setup);
    await prepareRogAccess();
    expect([...(gatherUsbRequest().sshPublicKeys ?? [])].sort()).toEqual(
      PC.map((k) => k.publicKey).sort(),
    );
  });

  it("offers this computer's keys unticked, and says which are from elsewhere", async () => {
    const setup = await savedOnPc();
    computer(MAC);
    rogProfile.apply(setup);
    await prepareRogAccess();
    expect(offeredKeys().map((k) => [k.label, k.elsewhere, rog.selectedKeyIds.has(k.id)])).toEqual([
      ["sam@mac", false, false],
      ["sam@pc", true, true],
      ["sam@work", true, true],
    ]);
  });

  it("isn't a change just because it was opened on another computer", async () => {
    const setup = await savedOnPc();
    computer([key("renamed.pub", "AAAApc", "another label"), ...MAC]);
    rogProfile.apply(setup);
    const loaded = JSON.stringify(rogProfile.capture("").ui);
    await prepareRogAccess();
    expect(JSON.stringify(rogProfile.capture("").ui)).toBe(loaded);
  });

  it("ticks nothing from a setup that only has key names, and keeps asking", async () => {
    computer(MAC);
    rogProfile.apply({ name: "old", ui: { selectedKeyIds: ["id_rsa.pub"] } });
    await prepareRogAccess();
    expect(gatherUsbRequest().sshPublicKeys).toBeUndefined();
    expect(await rogProfile.afterApply?.()).toMatch(/only the names of its SSH keys/);
    expect(rogProfile.capture("").ui).toMatchObject({ selectedKeyIds: ["id_rsa.pub"] });
  });

  it("counts only the keys that will be put on the handheld", async () => {
    await prepareRogAccess();
    rog.selectedKeyIds.add("ssh-ed25519 AAAAgone");
    const rows = rogAccessSummary().filter((r) => /ssh/i.test(r.key));
    expect(rows.map((r) => r.value).join()).toMatch(/\b2\b/);
  });
});
