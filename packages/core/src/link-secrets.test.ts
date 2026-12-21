import { describe, expect, it } from "vitest";
import {
  isLinkPublicKey,
  type LinkBundle,
  type LinkPasswords,
  MAX_BUNDLE_CHARS,
  newLinkKeyPair,
  openFilesFromLink,
  openFromLink,
  parseLinkBundle,
  sealFilesForLink,
  sealForLink,
} from "./link-secrets";

const REQUEST = "0123456789abcdef0123456789abcdef";
const OTHER_REQUEST = "fedcba9876543210fedcba9876543210";

const some: LinkPasswords = {
  "profile-a": { sunshinePass: "correct horse" },
  "profile-b": { sunshinePass: "p@ss'w\"ord $(id) `x`\n second line" },
};

describe("passwords locked for a handheld's one-time key", () => {
  it("open with that handheld's private half, and say what was sealed", async () => {
    const handheld = await newLinkKeyPair();
    for (const passwords of [{}, { one: { sunshinePass: "x" } }, some]) {
      const bundle = await sealForLink(handheld.publicKey, REQUEST, passwords);
      expect(await openFromLink(handheld.privateKey, REQUEST, bundle)).toEqual(passwords);
    }
  });

  it("survive the trip through JSON, as the server passes them", async () => {
    const handheld = await newLinkKeyPair();
    const bundle = JSON.parse(JSON.stringify(await sealForLink(handheld.publicKey, REQUEST, some)));
    expect(await openFromLink(handheld.privateKey, REQUEST, bundle)).toEqual(some);
  });

  it("do not open for another handheld or another request", async () => {
    const handheld = await newLinkKeyPair();
    const stranger = await newLinkKeyPair();
    const bundle = await sealForLink(handheld.publicKey, REQUEST, some);
    expect(await openFromLink(stranger.privateKey, REQUEST, bundle)).toBeNull();
    expect(await openFromLink(handheld.privateKey, OTHER_REQUEST, bundle)).toBeNull();
    expect(await openFromLink(handheld.privateKey, "not an id", bundle)).toBeNull();
  });

  it("do not open once anything in the bundle has been changed", async () => {
    const handheld = await newLinkKeyPair();
    const bundle = await sealForLink(handheld.publicKey, REQUEST, some);
    const other = await sealForLink(handheld.publicKey, REQUEST, some);
    const last = bundle.sealed.at(-5) === "A" ? "B" : "A";
    const flipped = `${bundle.sealed.slice(0, -5)}${last}${bundle.sealed.slice(-4)}`;
    const changed: unknown[] = [
      { ...bundle, sealed: flipped },
      { ...bundle, epk: other.epk },
      { ...bundle, v: 2 },
      { ...bundle, sealed: "" },
      "a string",
      null,
      [bundle],
    ];
    for (const bad of changed) {
      expect(await openFromLink(handheld.privateKey, REQUEST, bad)).toBeNull();
    }
  });

  it("are sealed afresh each time", async () => {
    const handheld = await newLinkKeyPair();
    const first = await sealForLink(handheld.publicKey, REQUEST, some);
    const second = await sealForLink(handheld.publicKey, REQUEST, some);
    expect(second.epk).not.toBe(first.epk);
    expect(second.sealed).not.toBe(first.sealed);
  });

  it("hold nothing readable", async () => {
    const handheld = await newLinkKeyPair();
    const text = JSON.stringify(await sealForLink(handheld.publicKey, REQUEST, some));
    expect(text).not.toContain("horse");
    expect(text).not.toContain("profile-a");
    expect(atob((JSON.parse(text) as LinkBundle).sealed)).not.toContain("horse");
  });

  it("drop anything that is not a Sunshine password", async () => {
    const handheld = await newLinkKeyPair();
    const loose = {
      a: { sunshinePass: "keep", acctPass: "drop" },
      b: { sunshinePass: "" },
      c: { wifiPass: "drop" },
    } as unknown as LinkPasswords;
    const bundle = await sealForLink(handheld.publicKey, REQUEST, loose);
    expect(await openFromLink(handheld.privateKey, REQUEST, bundle)).toEqual({
      a: { sunshinePass: "keep" },
    });
  });

  it("are refused a key or a request that is not one", async () => {
    const handheld = await newLinkKeyPair();
    await expect(sealForLink("nope", REQUEST, some)).rejects.toThrow();
    await expect(sealForLink(handheld.publicKey, "nope", some)).rejects.toThrow();
  });
});

describe("kept files' keys on their way to a handheld", () => {
  const KEY = "ab".repeat(32);
  const files = { "cocoon-0123": { name: "top.png", key: KEY } };

  it("open on the handheld they were locked for", async () => {
    const handheld = await newLinkKeyPair();
    const bundle = await sealFilesForLink(handheld.publicKey, REQUEST, files);
    expect(parseLinkBundle(bundle)).toEqual(bundle);
    expect(await openFilesFromLink(handheld.privateKey, REQUEST, bundle)).toEqual(files);
  });

  it("do not open on another handheld or for another request", async () => {
    const handheld = await newLinkKeyPair();
    const other = await newLinkKeyPair();
    const bundle = await sealFilesForLink(handheld.publicKey, REQUEST, files);
    expect(await openFilesFromLink(other.privateKey, REQUEST, bundle)).toBeNull();
    expect(await openFilesFromLink(handheld.privateKey, OTHER_REQUEST, bundle)).toBeNull();
  });

  it("hold nothing readable", async () => {
    const handheld = await newLinkKeyPair();
    const text = JSON.stringify(await sealFilesForLink(handheld.publicKey, REQUEST, files));
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("top.png");
  });

  it("drop an entry that is not a name and a key", async () => {
    const handheld = await newLinkKeyPair();
    const loose = {
      good: { name: "a.png", key: KEY, sha256: "drop" },
      short: { name: "b.png", key: "abcd" },
      nameless: { key: KEY },
    } as unknown as Parameters<typeof sealFilesForLink>[2];
    const bundle = await sealFilesForLink(handheld.publicKey, REQUEST, loose);
    expect(await openFilesFromLink(handheld.privateKey, REQUEST, bundle)).toEqual({
      good: { name: "a.png", key: KEY },
    });
  });

  it("are not taken for passwords, nor passwords for them", async () => {
    const handheld = await newLinkKeyPair();
    const keys = await sealFilesForLink(handheld.publicKey, REQUEST, files);
    const passwords = await sealForLink(handheld.publicKey, REQUEST, some);
    expect(await openFromLink(handheld.privateKey, REQUEST, keys)).toBeNull();
    expect(await openFilesFromLink(handheld.privateKey, REQUEST, passwords)).toBeNull();
  });
});

describe("a handheld's one-time key", () => {
  it("has a public half that fits a QR code and a private half that cannot be read out", async () => {
    const pair = await newLinkKeyPair();
    expect(pair.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(isLinkPublicKey(pair.publicKey)).toBe(true);
    expect(pair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", pair.privateKey)).rejects.toThrow();
  });

  it("is told apart from anything else", async () => {
    const { publicKey } = await newLinkKeyPair();
    expect(isLinkPublicKey(publicKey.slice(0, 40))).toBe(false);
    expect(isLinkPublicKey(`${publicKey.slice(0, 86)}!`)).toBe(false);
    // A compressed point starts 02 or 03, not 04.
    expect(isLinkPublicKey(`Ag${publicKey.slice(2)}`)).toBe(false);
    expect(isLinkPublicKey(42)).toBe(false);
    expect(isLinkPublicKey(undefined)).toBe(false);
  });
});

describe("what the server will keep", () => {
  it("is a bundle of the right shape and nothing more", async () => {
    const handheld = await newLinkKeyPair();
    const bundle = await sealForLink(handheld.publicKey, REQUEST, some);
    expect(parseLinkBundle(bundle)).toEqual(bundle);
    expect(parseLinkBundle({ ...bundle, extra: 1 })).toBeNull();
    expect(parseLinkBundle({ ...bundle, epk: "short" })).toBeNull();
    expect(parseLinkBundle({ ...bundle, sealed: "not base64!" })).toBeNull();
    expect(parseLinkBundle({ v: 1, epk: bundle.epk })).toBeNull();
    expect(parseLinkBundle(null)).toBeNull();
  });

  it("is refused when it is too big", async () => {
    const handheld = await newLinkKeyPair();
    const bundle = await sealForLink(handheld.publicKey, REQUEST, some);
    const big = { ...bundle, sealed: "A".repeat(MAX_BUNDLE_CHARS) };
    expect(parseLinkBundle(big)).toBeNull();
  });
});
