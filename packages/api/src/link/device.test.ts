import { beforeEach, describe, expect, it } from "vitest";
import type { D1Like } from "../db";
import { deleteAccountRecords } from "../db";
import { freshDb } from "../test-d1";
import { collectLink, decideLink, linkAsker, startLink } from "./db";
import {
  askerName,
  DEVICE_TOUCH_MS,
  DEVICE_TTL_MS,
  deviceReader,
  deviceRowId,
  deviceSignInRows,
  endDevice,
  endDevices,
  issueDeviceToken,
  listDevices,
  parseAsker,
} from "./device";

const T = 1_700_000_000_000;
const THOR = { client: "android", device: "AYN Thor" } as const;

describe("what a start request says is asking", () => {
  it("reads the app on a handheld", () => {
    expect(parseAsker({ client: "android", device: "AYN Thor" })).toEqual(THOR);
    expect(parseAsker({ client: "android", device: "  Retroid   Pocket 5 " })).toEqual({
      client: "android",
      device: "Retroid Pocket 5",
    });
  });

  it("is nothing for the setup page, which sends no body, and for a client it does not know", () => {
    expect(parseAsker(null)).toBeNull();
    expect(parseAsker("android")).toBeNull();
    expect(parseAsker({})).toBeNull();
    expect(parseAsker({ client: "ios", device: "Phone" })).toBeNull();
  });

  it("never keeps a device name that could be markup, a path or a wall of text", () => {
    for (const device of ["<b>Thor</b>", 'Thor"', "a/b", "", 7, "x".repeat(41), "-Thor"]) {
      expect(parseAsker({ client: "android", device })).toEqual({
        client: "android",
        device: "Android",
      });
    }
  });

  it("is named the way the PC app is", () => {
    expect(askerName(THOR)).toBe("The bootible app on AYN Thor");
  });
});

describe("a device token", () => {
  let db: D1Like;
  beforeEach(() => {
    db = freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    );
  });
  const as = (token: string) => `Device ${token}`;

  it("is what the app collects, and names the account it reads for", async () => {
    const s = await startLink(db, T, THOR);
    expect(await linkAsker(db, s.id)).toEqual(THOR);
    await decideLink(db, s.id, "acct-1", true, T);
    const got = await collectLink(db, s.id, s.secret, T);
    if (got.state !== "approved") throw new Error("not approved");
    expect(got.kind).toBe("device");
    expect(got.expiresAt).toBe(T + DEVICE_TTL_MS);
    expect(await deviceReader(db, as(got.token), T + 1)).toMatchObject({ accountId: "acct-1" });
  });

  it("is kept as a hash, never as itself", async () => {
    const { token } = await issueDeviceToken(db, "acct-1", THOR, T);
    const { results } = await db
      .prepare("SELECT * FROM device_token")
      .all<Record<string, unknown>>();
    expect(JSON.stringify(results)).not.toContain(token);
  });

  it("is refused under any other scheme, when unknown, and for the setup page's request", async () => {
    const { token } = await issueDeviceToken(db, "acct-1", THOR, T);
    expect(await deviceReader(db, `Link ${token}`, T)).toBeNull();
    expect(await deviceReader(db, `Bearer ${token}`, T)).toBeNull();
    expect(await deviceReader(db, as("0".repeat(64)), T)).toBeNull();
    expect(await deviceReader(db, undefined, T)).toBeNull();
    const page = await startLink(db, T);
    expect(await linkAsker(db, page.id)).toBeNull();
  });

  it("lasts 30 days from its last use, not from when it was made", async () => {
    const { token } = await issueDeviceToken(db, "acct-1", THOR, T);
    const day = 86_400_000;
    expect(await deviceReader(db, as(token), T + 29 * day)).not.toBeNull();
    expect(await deviceReader(db, as(token), T + 58 * day)).not.toBeNull();
    expect(await deviceReader(db, as(token), T + 58 * day + DEVICE_TTL_MS)).toBeNull();
  });

  it("writes nothing for a read soon after the last one", async () => {
    const { token } = await issueDeviceToken(db, "acct-1", THOR, T);
    await deviceReader(db, as(token), T + DEVICE_TOUCH_MS - 1);
    expect((await listDevices(db, "acct-1", T))[0]?.last_used_at).toBe(T);
    await deviceReader(db, as(token), T + DEVICE_TOUCH_MS);
    expect((await listDevices(db, "acct-1", T))[0]?.last_used_at).toBe(T + DEVICE_TOUCH_MS);
  });

  it("is listed for its own account only, and not once it has run out", async () => {
    await issueDeviceToken(db, "acct-1", THOR, T);
    await issueDeviceToken(db, "acct-2", { client: "android", device: "Odin 2" }, T);
    expect((await listDevices(db, "acct-1", T + 1)).map((d) => d.device)).toEqual(["AYN Thor"]);
    expect(await listDevices(db, "acct-1", T + DEVICE_TTL_MS)).toEqual([]);
  });

  it("is listed like a sign-in, under an id no browser's sign-in can have", async () => {
    await issueDeviceToken(db, "acct-1", THOR, T);
    const [device] = await listDevices(db, "acct-1", T);
    if (!device) throw new Error("no device");
    const [row] = deviceSignInRows([device], device.id);
    expect(row).toEqual({
      id: `device-${device.id}`,
      device: "The bootible app on AYN Thor",
      startedAt: new Date(T).toISOString(),
      lastUsedAt: new Date(T).toISOString(),
      current: true,
    });
    expect(deviceSignInRows([device])[0]?.current).toBe(false);
    expect(deviceRowId(`device-${device.id}`)).toBe(device.id);
    expect(deviceRowId("0123456789abcdef")).toBeNull();
  });

  it("ends when it is signed out, and only by its own account", async () => {
    const { token } = await issueDeviceToken(db, "acct-1", THOR, T);
    const [device] = await listDevices(db, "acct-1", T);
    if (!device) throw new Error("no device");
    expect(await endDevice(db, "acct-2", device.id)).toBe(false);
    expect(await deviceReader(db, as(token), T + 1)).not.toBeNull();
    expect(await endDevice(db, "acct-1", device.id)).toBe(true);
    expect(await deviceReader(db, as(token), T + 1)).toBeNull();
    expect(await endDevice(db, "acct-1", device.id)).toBe(false);
  });

  it("ends with every other device of the account, and with the account", async () => {
    const one = await issueDeviceToken(db, "acct-1", THOR, T);
    await issueDeviceToken(db, "acct-1", THOR, T);
    const theirs = await issueDeviceToken(db, "acct-2", THOR, T);
    expect(await endDevices(db, "acct-1")).toBe(2);
    expect(await deviceReader(db, as(one.token), T + 1)).toBeNull();
    expect(await deviceReader(db, as(theirs.token), T + 1)).not.toBeNull();
    await db.prepare(`CREATE TABLE "twoFactor" ("userId" text)`).run();
    await db.prepare(`CREATE TABLE "passkey" ("userId" text)`).run();
    await deleteAccountRecords(db, "acct-2");
    expect(await deviceReader(db, as(theirs.token), T + 1)).toBeNull();
  });

  it("is swept away with the other run-out rows when a request starts", async () => {
    await issueDeviceToken(db, "acct-1", THOR, T);
    await startLink(db, T + DEVICE_TTL_MS);
    const { results } = await db.prepare("SELECT id FROM device_token").all();
    expect(results).toEqual([]);
  });
});
