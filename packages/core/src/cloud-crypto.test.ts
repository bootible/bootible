import { describe, expect, it } from "vitest";
import {
  createKeyMaterial,
  decryptSecrets,
  encryptSecrets,
  type KdfParams,
  rewrapWithPassphrase,
  rewrapWithRecovery,
  unlockWithPassphrase,
  unlockWithRecovery,
} from "./cloud-crypto";

// Light KDF so the suite is fast; the scheme is identical, only the cost differs.
const FAST: KdfParams = { memorySize: 1024, iterations: 1, parallelism: 1 };
const secrets = { sunshinePassword: "hunter2", note: "café ☕ unicode" };

describe("cloud-crypto E2E key scheme", () => {
  it("round-trips: create → passphrase unlock → decrypt", async () => {
    const setup = await createKeyMaterial("correct horse battery", FAST);
    const enc = await encryptSecrets(setup.dek, secrets);
    const unlocked = await unlockWithPassphrase(setup.material, "correct horse battery");
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) return;
    expect(await decryptSecrets(unlocked.value, enc)).toEqual({ ok: true, value: secrets });
  });

  it("recovers via the recovery code (and tolerates messy formatting)", async () => {
    const setup = await createKeyMaterial("pw", FAST);
    const enc = await encryptSecrets(setup.dek, secrets);
    const messy = setup.recoveryCode.toLowerCase().replace(/-/g, " ");
    const r = await unlockWithRecovery(setup.material, messy);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await decryptSecrets(r.value, enc)).toEqual({ ok: true, value: secrets });
  });

  it("rejects a wrong passphrase with a typed failure", async () => {
    const setup = await createKeyMaterial("right", FAST);
    expect(await unlockWithPassphrase(setup.material, "wrong")).toEqual({
      ok: false,
      error: "bad-passphrase",
    });
  });

  it("re-wrap: new passphrase unlocks the same DEK; old fails; recovery still works", async () => {
    const setup = await createKeyMaterial("old", FAST);
    const enc = await encryptSecrets(setup.dek, secrets);
    const m2 = await rewrapWithPassphrase(setup.material, setup.dek, "new", FAST);
    expect((await unlockWithPassphrase(m2, "old")).ok).toBe(false);
    const r = await unlockWithPassphrase(m2, "new");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await decryptSecrets(r.value, enc)).toEqual({ ok: true, value: secrets });
    expect((await unlockWithRecovery(m2, setup.recoveryCode)).ok).toBe(true);
  });

  it("re-wrap keeps the material's own KDF cost, so the recovery code still opens it", async () => {
    const setup = await createKeyMaterial("old", FAST);
    const m2 = await rewrapWithPassphrase(setup.material, setup.dek, "new");
    expect(m2.params).toEqual(FAST);
    expect((await unlockWithPassphrase(m2, "new")).ok).toBe(true);
    expect((await unlockWithRecovery(m2, setup.recoveryCode)).ok).toBe(true);
  });

  it("new recovery code: opens the same DEK; the old code fails; the passphrase still works", async () => {
    const setup = await createKeyMaterial("pass", FAST);
    const enc = await encryptSecrets(setup.dek, secrets);
    const made = await rewrapWithRecovery(setup.material, setup.dek);
    expect(made.recoveryCode).not.toBe(setup.recoveryCode);
    expect(made.recoveryCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/);
    expect((await unlockWithRecovery(made.material, setup.recoveryCode)).ok).toBe(false);
    const r = await unlockWithRecovery(made.material, made.recoveryCode);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await decryptSecrets(r.value, enc)).toEqual({ ok: true, value: secrets });
    // The passphrase's wrap is carried over untouched.
    expect(made.material.wrappedByPassphrase).toBe(setup.material.wrappedByPassphrase);
    expect(made.material.passphraseSalt).toBe(setup.material.passphraseSalt);
    expect((await unlockWithPassphrase(made.material, "pass")).ok).toBe(true);
    expect(JSON.stringify(made.material)).not.toContain(made.recoveryCode);
  });

  it("a wrong DEK fails to decrypt secrets (GCM tag rejects, no garbage)", async () => {
    const a = await createKeyMaterial("a", FAST);
    const b = await createKeyMaterial("b", FAST);
    const enc = await encryptSecrets(a.dek, secrets);
    expect(await decryptSecrets(b.dek, enc)).toEqual({ ok: false, error: "decrypt-failed" });
  });

  it("server-visible material leaks neither the DEK, secrets, nor recovery code", async () => {
    const setup = await createKeyMaterial("pw", FAST);
    const enc = await encryptSecrets(setup.dek, secrets);
    const stored = JSON.stringify(setup.material);
    expect(stored).not.toContain(Buffer.from(setup.dek).toString("base64"));
    expect(stored).not.toContain("hunter2");
    expect(stored).not.toContain(setup.recoveryCode);
    expect(stored).not.toContain(setup.recoveryCode.replace(/-/g, ""));
    expect(enc).not.toContain("hunter2");
  });

  it("encrypting the same secrets twice yields different ciphertext (random IV)", async () => {
    const setup = await createKeyMaterial("pw", FAST);
    expect(await encryptSecrets(setup.dek, secrets)).not.toEqual(
      await encryptSecrets(setup.dek, secrets),
    );
  });
});
