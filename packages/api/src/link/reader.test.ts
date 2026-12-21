import { beforeEach, describe, expect, it } from "vitest";
import type { D1Like, ProfileRow } from "../db";
import { freshDb } from "../test-d1";
import { collectLink, decideLink, startLink, TOKEN_TTL_MS } from "./db";
import { forLinkReader, linkReader } from "./reader";

const T = 1_800_000_000_000;

const row: ProfileRow = {
  id: "p1",
  name: "Deck",
  device_id: null,
  base_id: null,
  ui_json: "{}",
  secrets_enc: null,
  version: 1,
  updated_at: T,
  deleted: 0,
};

describe("link reader", () => {
  let db: D1Like;
  let token: string;
  beforeEach(async () => {
    db = freshDb(
      "0000_better_auth.sql",
      "0005_link.sql",
      "0006_link_secrets.sql",
      "0009_device.sql",
    );
    const s = await startLink(db, T);
    await decideLink(db, s.id, "acct-1", true, T + 1);
    const collected = await collectLink(db, s.id, s.secret, T + 2);
    if (collected.state !== "approved") throw new Error("setup: not approved");
    token = collected.token;
  });

  it("reads the account from a Link header", async () => {
    expect(await linkReader(db, `Link ${token}`, T + 3)).toBe("acct-1");
  });

  it("ignores a Bearer header", async () => {
    expect(await linkReader(db, `Bearer ${token}`, T + 3)).toBeNull();
  });

  it("ignores a missing header", async () => {
    expect(await linkReader(db, undefined, T + 3)).toBeNull();
  });

  it("ignores a token it does not know", async () => {
    expect(await linkReader(db, "Link nope", T + 3)).toBeNull();
  });

  it("ignores a token past its hour", async () => {
    expect(await linkReader(db, `Link ${token}`, T + 2 + TOKEN_TTL_MS + 1)).toBeNull();
  });

  it("strips saved passwords from a profile", () => {
    expect(forLinkReader({ ...row, secrets_enc: "abc" }).secrets_enc).toBeNull();
  });

  it("leaves the rest of the profile alone", () => {
    expect(forLinkReader({ ...row, secrets_enc: "abc" })).toEqual(row);
  });
});
