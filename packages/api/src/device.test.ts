import { describe, expect, it } from "vitest";
import { getProfile, upsertProfile } from "./db";
import type { Bindings } from "./env";
import app from "./index";
import { freshDb, withAuthShape } from "./test-d1";

/**
 * The bootible app on a handheld, from its first call to its sign-out, against
 * the whole server: it asks, a signed-in phone allows it, and what it holds
 * reads profiles, is listed in the account space, and can be ended from there.
 */

interface SignIn {
  id: string;
  device: string;
  current: boolean;
}

let hosts = 0;

async function setup() {
  const ORIGIN = `http://d${++hosts}.test`;
  const db = freshDb(
    "0000_better_auth.sql",
    "0001_app.sql",
    "0002_two_factor.sql",
    "0005_link.sql",
    "0006_link_secrets.sql",
    "0007_passkey.sql",
    "0008_account_files.sql",
    "0009_device.sql",
  );
  const env = {
    DATABASE: withAuthShape(db),
    ALLOWED_ORIGINS: "https://bootible.dev",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
  } as unknown as Bindings;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'U', 'u@example.com', 1, ?, ?)`,
    )
    .bind(now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId) VALUES ('s1', ?, 'tok-1', ?, ?, 'u1')`,
    )
    .bind(new Date(Date.now() + 3_600_000).toISOString(), now, now)
    .run();
  const profile = {
    name: "Thor",
    device_id: "ayn-thor",
    base_id: null,
    ui_json: "{}",
    secrets_enc: "sealed",
    version: 1,
    updated_at: 1,
  };
  await upsertProfile(db, "u1", { id: "keep", ...profile, deleted: 0 });
  await upsertProfile(db, "u1", { id: "gone", ...profile, deleted: 1 });
  await upsertProfile(db, "u2", { id: "theirs", ...profile, deleted: 0 });
  /** A profile of the account's for a Windows handheld, made on a PC. */
  const addAllyProfile = () =>
    upsertProfile(db, "u1", {
      id: "ally",
      ...profile,
      name: "Ally",
      device_id: "rog-ally",
      deleted: 0,
    });

  const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
  const json = { "content-type": "application/json" };
  /** The phone, signed in, on this server's own pages. */
  const phone = { Authorization: "Bearer tok-1", Origin: ORIGIN };
  const asPhone = (path: string, body?: unknown) =>
    call(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...json, ...phone },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  /** The app's whole sign-in: ask, the phone says yes, collect. Sends no Origin anywhere. */
  async function signInDevice(device = "AYN Thor") {
    const started = (await (
      await call("/api/link", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ client: "android", device }),
      })
    ).json()) as { id: string; code: string; secret: string };
    const page = await asPhone(`/link/${started.id}`);
    expect((await asPhone(`/api/link/${started.id}/decide`, { allow: true })).status).toBe(200);
    const got = (await (
      await call(`/api/link/${started.id}`, { headers: { "X-Link-Secret": started.secret } })
    ).json()) as { state: string; token: string; email?: string; kind?: string };
    expect(got).toMatchObject({ state: "approved", kind: "device", email: "u@example.com" });
    return { token: got.token, code: started.code, page: await page.text() };
  }

  const asDevice = (token: string, path: string, method = "GET") =>
    call(path, { method, headers: { Authorization: `Device ${token}` } });
  const signIns = async (): Promise<SignIn[]> =>
    ((await (await asPhone("/api/account/overview")).json()) as { signIns: SignIn[] }).signIns;
  /** The app saving a profile: its token, and no Origin. */
  const save = (token: string, id: string, body: unknown) =>
    call(`/api/profiles/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { ...json, Authorization: `Device ${token}` },
      body: JSON.stringify(body),
    });
  const stored = (account: string, id: string) => getProfile(db, account, id);

  return { call, asPhone, signInDevice, asDevice, signIns, save, stored, addAllyProfile };
}

describe("the bootible app on a handheld", () => {
  it("is named on the phone's page, with how long it stays signed in and the step that sends kept files", async () => {
    const s = await setup();
    const { page, code } = await s.signInDevice();
    expect(page).toContain(
      "The bootible app on AYN Thor wants to read your saved profiles, and to save changes to the ones for Android handhelds.",
    );
    expect(page).toContain(
      "It can't change any other profile, and it can't see your saved passwords.",
    );
    expect(page).toContain("30 days after it was last used");
    expect(page).not.toContain("for one hour");
    expect(page).toContain(code);
    expect(page).toContain("Signed in as u@example.com");
    expect(page).toContain('<script src="/link/unlock.js" defer></script>');
    expect(page).toContain("Send your saved files too?");
    expect(page).not.toContain("Send your saved passwords too?");
  });

  it("reads the list of the account's kept files, and can't send, replace or remove one", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const list = await s.asDevice(token, "/api/files");
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ files: [] });
    expect((await s.asDevice("not-a-token", "/api/files")).status).toBe(401);
    expect((await s.asDevice(token, "/api/files/cocoon-1/begin", "POST")).status).toBe(401);
    expect((await s.asDevice(token, "/api/files/cocoon-1/chunks/0", "PUT")).status).toBe(401);
    expect((await s.asDevice(token, "/api/files/cocoon-1/commit", "POST")).status).toBe(401);
    expect((await s.asDevice(token, "/api/files/cocoon-1", "DELETE")).status).toBe(401);
  });

  it("takes its files' keys once, from the phone that allowed it", async () => {
    const s = await setup();
    const started = (await (
      await s.call("/api/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client: "android", device: "AYN Thor" }),
      })
    ).json()) as { id: string; secret: string };
    const mine = { headers: { "X-Link-Secret": started.secret } };
    const secrets = `/api/link/${started.id}/secrets`;
    expect((await s.asPhone(`/api/link/${started.id}/decide`, { allow: true })).status).toBe(200);
    expect((await s.call(`/api/link/${started.id}`, mine)).status).toBe(200);
    // Signed in, and still waiting for the phone to finish with the passphrase.
    expect((await s.call(secrets, mine)).status).toBe(204);
    const bundle = { v: 1, epk: `BA${"A".repeat(85)}`, sealed: "QUJD" };
    expect((await s.asPhone(secrets, bundle)).status).toBe(200);
    const wrong = { headers: { "X-Link-Secret": "0".repeat(64) } };
    expect((await s.call(secrets, wrong)).status).toBe(404);
    expect(await (await s.call(secrets, mine)).json()).toEqual(bundle);
    expect((await s.call(secrets, mine)).status).toBe(404);
  });

  it("reads the account's live profiles, without their saved passwords", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const list = (await (await s.asDevice(token, "/api/profiles")).json()) as {
      profiles: { id: string }[];
    };
    expect(list.profiles.map((p) => p.id)).toEqual(["keep"]);
    const one = (await (await s.asDevice(token, "/api/profiles/keep")).json()) as {
      name: string;
      device_id: string;
      secrets_enc: string | null;
    };
    expect(one).toMatchObject({ name: "Thor", device_id: "ayn-thor", secrets_enc: null });
    expect((await s.asDevice(token, "/api/profiles/theirs")).status).toBe(404);
  });

  it("saves a change to an Android handheld's profile, keeping its saved passwords", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const before = Date.now();
    const res = await s.save(token, "keep", {
      name: "Thor, evening",
      ui_json: '{"apps":["obtainium"]}',
      expect_version: 1,
      // None of these is the handheld's to set.
      device_id: "rog-ally",
      secrets_enc: "forged",
      version: 99,
      updated_at: 5,
      deleted: true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: 2 });
    const stored = await s.stored("u1", "keep");
    expect(stored).toMatchObject({
      name: "Thor, evening",
      ui_json: '{"apps":["obtainium"]}',
      device_id: "ayn-thor",
      secrets_enc: "sealed",
      version: 2,
      deleted: 0,
    });
    expect(stored?.updated_at).toBeGreaterThanOrEqual(before);
  });

  it("does not replace a profile that was changed somewhere else since it was loaded", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const save = { name: "Mine", ui_json: "{}", expect_version: 1 };
    expect((await s.save(token, "keep", save)).status).toBe(200);
    // The same save again is now a version behind.
    const late = await s.save(token, "keep", { ...save, name: "Late" });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "changed", version: 2 });
    expect(await s.stored("u1", "keep")).toMatchObject({ name: "Mine", version: 2 });
  });

  it("adds a new profile for an Android handheld, and never over one that is there", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const fresh = { name: "Thor (2)", ui_json: '{"apps":[]}', device_id: "ayn-thor" };
    const res = await s.save(token, "new-1", fresh);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: 1 });
    expect(await s.stored("u1", "new-1")).toMatchObject({
      name: "Thor (2)",
      device_id: "ayn-thor",
      base_id: null,
      secrets_enc: null,
      version: 1,
      deleted: 0,
    });
    // The same id again, and the id of a profile that is already there.
    expect((await s.save(token, "new-1", fresh)).status).toBe(409);
    const over = await s.save(token, "keep", fresh);
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "exists" });
    expect(await s.stored("u1", "keep")).toMatchObject({ name: "Thor", version: 1 });
    expect((await s.save(token, "has space", fresh)).status).toBe(400);
  });

  it("cannot change or add a profile for a device that is not an Android handheld", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    await s.addAllyProfile();
    const save = { name: "Changed", ui_json: '{"ssh":{"keys":["attacker"]}}' };
    const change = await s.save(token, "ally", { ...save, expect_version: 1 });
    expect(change.status).toBe(403);
    expect(await change.json()).toEqual({ error: "not-android" });
    expect(await s.stored("u1", "ally")).toMatchObject({ name: "Ally", ui_json: "{}", version: 1 });
    for (const device_id of ["rog-ally", "steamdeck", "", undefined]) {
      expect((await s.save(token, "new-2", { ...save, device_id })).status).toBe(403);
    }
    expect(await s.stored("u1", "new-2")).toBeNull();
  });

  it("cannot bring back a deleted profile, or reach another account's", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const save = { name: "Changed", ui_json: "{}", expect_version: 1 };
    expect((await s.save(token, "gone", save)).status).toBe(404);
    expect(await s.stored("u1", "gone")).toMatchObject({ name: "Thor", deleted: 1, version: 1 });
    expect((await s.save(token, "theirs", save)).status).toBe(404);
    expect(await s.stored("u2", "theirs")).toMatchObject({ name: "Thor", version: 1 });
    expect((await s.save(token, "nowhere", save)).status).toBe(404);
  });

  it("refuses a save with no name, with choices that are not an object, or with no token", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const save = { name: "Thor", ui_json: "{}", expect_version: 1 };
    expect((await s.save(token, "keep", { ...save, name: "  " })).status).toBe(400);
    for (const ui_json of ["", "not json", "[]", '"text"', "null", 7]) {
      const res = await s.save(token, "keep", { ...save, ui_json });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "bad-choices" });
    }
    expect((await s.save("not-a-token", "keep", save)).status).toBe(401);
    expect(await s.stored("u1", "keep")).toMatchObject({ name: "Thor", version: 1 });
  });

  it("stops saving once it is signed out", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    expect((await s.asDevice(token, "/api/device/sign-out", "POST")).status).toBe(200);
    const save = { name: "After", ui_json: "{}", expect_version: 1 };
    expect((await s.save(token, "keep", save)).status).toBe(401);
    expect(await s.stored("u1", "keep")).toMatchObject({ name: "Thor", version: 1 });
  });

  it("cannot delete a profile, or change a key or the account", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    expect((await s.asDevice(token, "/api/profiles/keep", "DELETE")).status).toBe(401);
    expect((await s.asDevice(token, "/api/keys")).status).toBe(401);
    expect((await s.asDevice(token, "/api/account/overview")).status).toBe(401);
    expect((await s.asDevice(token, "/api/account", "DELETE")).status).toBe(401);
  });

  it("is listed in the account space beside the browsers, and can be signed out there", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    const rows = await s.signIns();
    expect(rows.map((r) => [r.device, r.current])).toEqual([
      ["Unknown device", true],
      ["The bootible app on AYN Thor", false],
    ]);
    const id = rows[1]?.id ?? "";
    expect((await s.asPhone("/api/account/sign-ins/end", { id })).status).toBe(200);
    expect((await s.asDevice(token, "/api/profiles")).status).toBe(401);
    expect((await s.signIns()).map((r) => r.device)).toEqual(["Unknown device"]);
    expect((await s.asPhone("/api/account/sign-ins/end", { id })).status).toBe(404);
  });

  it("is signed out by Sign out everywhere else", async () => {
    const s = await setup();
    const thor = await s.signInDevice();
    const odin = await s.signInDevice("Odin 2");
    const res = await s.asPhone("/api/account/sign-ins/end-others", {});
    expect(await res.json()).toEqual({ ok: true, ended: 2 });
    expect((await s.asDevice(thor.token, "/api/profiles")).status).toBe(401);
    expect((await s.asDevice(odin.token, "/api/profiles")).status).toBe(401);
  });

  it("sees where the account is signed in, with itself marked, and never a token", async () => {
    const s = await setup();
    const thor = await s.signInDevice();
    await s.signInDevice("Odin 2");
    const res = await s.asDevice(thor.token, "/api/device/sign-ins");
    const text = await res.text();
    expect(text).not.toContain(thor.token);
    expect(text).not.toContain("tok-1");
    const rows = (JSON.parse(text) as { signIns: SignIn[] }).signIns;
    expect(rows[0]).toMatchObject({ device: "The bootible app on AYN Thor", current: true });
    expect(rows.map((r) => r.device).sort()).toEqual([
      "The bootible app on AYN Thor",
      "The bootible app on Odin 2",
      "Unknown device",
    ]);
    expect(rows.filter((r) => r.current)).toHaveLength(1);
  });

  it("signs itself out, and nothing else", async () => {
    const s = await setup();
    const thor = await s.signInDevice();
    const odin = await s.signInDevice("Odin 2");
    expect((await s.asDevice(thor.token, "/api/device/sign-out", "POST")).status).toBe(200);
    expect((await s.asDevice(thor.token, "/api/profiles")).status).toBe(401);
    expect((await s.asDevice(thor.token, "/api/device/sign-ins")).status).toBe(401);
    expect((await s.asDevice(odin.token, "/api/profiles")).status).toBe(200);
    expect((await s.asPhone("/api/account/overview")).status).toBe(200);
    // It has no way to end another sign-in: the account space's call wants the account itself.
    const rows = (
      (await (await s.asDevice(odin.token, "/api/device/sign-ins")).json()) as {
        signIns: SignIn[];
      }
    ).signIns;
    const browser = rows.find((r) => r.device === "Unknown device")?.id ?? "";
    const res = await s.call("/api/account/sign-ins/end", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Device ${odin.token}` },
      body: JSON.stringify({ id: browser }),
    });
    expect(res.status).toBe(401);
    expect((await s.asPhone("/api/account/overview")).status).toBe(200);
  });

  it("is refused with no token, and with the setup page's kind of token", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    expect((await s.call("/api/device/sign-ins")).status).toBe(401);
    expect((await s.call("/api/device/sign-out", { method: "POST" })).status).toBe(401);
    const asLink = { headers: { Authorization: `Link ${token}`, Origin: "https://bootible.dev" } };
    expect((await s.call("/api/profiles", asLink)).status).toBe(401);
  });

  it("is signed out when the password is changed with every other sign-in", async () => {
    const s = await setup();
    const { token } = await s.signInDevice();
    expect(
      (await s.asPhone("/api/account/password/set", { newPassword: "first-password-123" })).status,
    ).toBe(200);
    const kept = await s.asPhone("/api/auth/change-password", {
      currentPassword: "first-password-123",
      newPassword: "second-password-123",
    });
    expect(kept.status).toBe(200);
    expect((await s.asDevice(token, "/api/profiles")).status).toBe(200);
    const wrong = await s.asPhone("/api/auth/change-password", {
      currentPassword: "not-the-password",
      newPassword: "third-password-123",
      revokeOtherSessions: true,
    });
    expect(wrong.ok).toBe(false);
    expect((await s.asDevice(token, "/api/profiles")).status).toBe(200);
    const changed = await s.asPhone("/api/auth/change-password", {
      currentPassword: "second-password-123",
      newPassword: "third-password-123",
      revokeOtherSessions: true,
    });
    expect(changed.status).toBe(200);
    expect((await s.asDevice(token, "/api/profiles")).status).toBe(401);
  });
});
