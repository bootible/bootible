import { beforeEach, describe, expect, it } from "vitest";
import type { D1Like } from "../db";
import { freshDb } from "../test-d1";
import {
  accountForToken,
  CODE_ALPHABET,
  collectLink,
  decideLink,
  peekLink,
  REQUEST_TTL_MS,
  startLink,
  TOKEN_TTL_MS,
} from "./db";

const T = 1_800_000_000_000;

describe("link store", () => {
  let db: D1Like;
  beforeEach(() => {
    db = freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    );
  });

  it("starts a request with a 4-character code from the alphabet", async () => {
    const s = await startLink(db, T);
    expect(s.id).toMatch(/^[a-f0-9]{32}$/);
    expect(s.secret).toMatch(/^[a-f0-9]{64}$/);
    expect([...s.code].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
    expect(s.code).toHaveLength(4);
    expect(s.expiresAt).toBe(T + REQUEST_TTL_MS);
  });

  it("shows the phone the code and status", async () => {
    const s = await startLink(db, T);
    expect(await peekLink(db, s.id, T + 1)).toEqual({ code: s.code, status: "waiting" });
    expect(await peekLink(db, "nope", T + 1)).toBeNull();
  });

  it("does not store the secret", async () => {
    const s = await startLink(db, T);
    const { results } = await db
      .prepare("SELECT * FROM link_request")
      .all<Record<string, unknown>>();
    expect(results).toHaveLength(1);
    expect(results.flatMap((r) => Object.values(r)).includes(s.secret)).toBe(false);
  });

  it("is waiting until decided, then gives the token once", async () => {
    const s = await startLink(db, T);
    expect(await collectLink(db, s.id, s.secret, T + 1)).toEqual({ state: "waiting" });
    expect(await decideLink(db, s.id, "acct-1", true, T + 2)).toBe(true);
    const got = await collectLink(db, s.id, s.secret, T + 3);
    expect(got.state).toBe("approved");
    if (got.state !== "approved") throw new Error("unreachable");
    expect(got.expiresAt).toBe(T + 3 + TOKEN_TTL_MS);
    expect(await accountForToken(db, got.token, T + 4)).toBe("acct-1");
    expect(await collectLink(db, s.id, s.secret, T + 5)).toEqual({ state: "expired" });
  });

  it("gives the approving account's email with the token", async () => {
    await db
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('acct-1', 'U', 'u@example.com', 1, '2026-12-07', '2026-12-07')`,
      )
      .run();
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    const got = await collectLink(db, s.id, s.secret, T + 2);
    expect(got).toMatchObject({ state: "approved", email: "u@example.com" });
    expect(Object.keys(got).sort()).toEqual(["email", "expiresAt", "state", "token"]);
  });

  it("gives no email when the account has none", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    const got = await collectLink(db, s.id, s.secret, T + 2);
    expect(got.state).toBe("approved");
    expect(got).not.toHaveProperty("email");
  });

  it("leaves the code collectable when the account's email cannot be read", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    await db.prepare('ALTER TABLE "user" RENAME TO user_away').run();
    await expect(collectLink(db, s.id, s.secret, T + 2)).rejects.toThrow();
    await db.prepare('ALTER TABLE user_away RENAME TO "user"').run();
    expect((await collectLink(db, s.id, s.secret, T + 3)).state).toBe("approved");
  });

  it("does not store the token", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    const got = await collectLink(db, s.id, s.secret, T + 2);
    if (got.state !== "approved") throw new Error("unreachable");
    const { results } = await db.prepare("SELECT * FROM link_token").all<Record<string, unknown>>();
    expect(results.flatMap((r) => Object.values(r)).includes(got.token)).toBe(false);
  });

  it("a wrong secret collects nothing, even after approval", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    expect(await collectLink(db, s.id, "0".repeat(64), T + 2)).toEqual({ state: "expired" });
    expect((await collectLink(db, s.id, s.secret, T + 3)).state).toBe("approved");
  });

  it("a refusal is final", async () => {
    const s = await startLink(db, T);
    expect(await decideLink(db, s.id, "acct-1", false, T + 1)).toBe(true);
    expect(await collectLink(db, s.id, s.secret, T + 2)).toEqual({ state: "refused" });
    expect(await decideLink(db, s.id, "acct-1", true, T + 3)).toBe(false);
    expect(await collectLink(db, s.id, s.secret, T + 4)).toEqual({ state: "refused" });
  });

  it("cannot be decided twice", async () => {
    const s = await startLink(db, T);
    expect(await decideLink(db, s.id, "acct-1", true, T + 1)).toBe(true);
    expect(await decideLink(db, s.id, "acct-2", true, T + 2)).toBe(false);
    const got = await collectLink(db, s.id, s.secret, T + 3);
    if (got.state !== "approved") throw new Error("unreachable");
    expect(await accountForToken(db, got.token, T + 4)).toBe("acct-1");
  });

  it("runs out after 10 minutes", async () => {
    const s = await startLink(db, T);
    const end = T + REQUEST_TTL_MS;
    expect(await peekLink(db, s.id, end - 1)).not.toBeNull();
    expect(await peekLink(db, s.id, end)).toBeNull();
    expect(await decideLink(db, s.id, "acct-1", true, end)).toBe(false);
    expect(await collectLink(db, s.id, s.secret, end)).toEqual({ state: "expired" });
  });

  it("an approval left uncollected runs out too", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    expect(await collectLink(db, s.id, s.secret, T + REQUEST_TTL_MS)).toEqual({
      state: "expired",
    });
  });

  it("a token stops working after 1 hour", async () => {
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    const got = await collectLink(db, s.id, s.secret, T + 2);
    if (got.state !== "approved") throw new Error("unreachable");
    expect(await accountForToken(db, got.token, got.expiresAt - 1)).toBe("acct-1");
    expect(await accountForToken(db, got.token, got.expiresAt)).toBeNull();
  });

  it("an unknown token reads as no account", async () => {
    expect(await accountForToken(db, "f".repeat(64), T)).toBeNull();
  });

  it("starting a request removes rows past expiry", async () => {
    const old = await startLink(db, T);
    await decideLink(db, old.id, "acct-1", true, T + 1);
    const got = await collectLink(db, old.id, old.secret, T + 2);
    if (got.state !== "approved") throw new Error("unreachable");
    const stale = await startLink(db, T + 3);
    await startLink(db, T + 3 + TOKEN_TTL_MS + 1);
    const requests = await db.prepare("SELECT id FROM link_request").all<{ id: string }>();
    expect(requests.results.map((r) => r.id)).not.toContain(stale.id);
    expect(requests.results).toHaveLength(1);
    const tokens = await db.prepare("SELECT token_hash FROM link_token").all();
    expect(tokens.results).toHaveLength(0);
  });
});
