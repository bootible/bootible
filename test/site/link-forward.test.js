import { describe, expect, it } from "vitest";
import worker from "../../cloudflare/_worker.js";

const ID = "0123456789abcdef0123456789abcdef";
const env = { ASSETS: { fetch: async () => new Response("asset") } };

const get = (url) => worker.fetch(new Request(url), env);

describe("QR address forwarding", () => {
  it("sends the production host to the production API", async () => {
    const res = await get(`https://bootible.dev/l/${ID}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`https://api.bootible.dev/link/${ID}`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sends a Pages preview host to the staging API", async () => {
    const res = await get(`https://abc123.bootible-a2h.pages.dev/l/${ID}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`https://api.staging.bootible.dev/link/${ID}`);
  });

  it("sends localhost to the staging API", async () => {
    const res = await get(`http://localhost:8788/l/${ID}`);
    expect(res.headers.get("Location")).toBe(`https://api.staging.bootible.dev/link/${ID}`);
  });

  it("does not carry over a query string", async () => {
    const res = await get(`https://bootible.dev/l/${ID}?next=https://evil.example`);
    expect(res.headers.get("Location")).toBe(`https://api.bootible.dev/link/${ID}`);
  });

  it.each([
    ["too short", "/l/abc123"],
    ["not hex", `/l/${"g".repeat(32)}`],
    ["upper case", `/l/${ID.toUpperCase()}`],
    ["too long", `/l/${ID}0`],
    ["extra path", `/l/${ID}/more`],
    ["no id", "/l/"],
  ])("answers 404 for a malformed id (%s)", async (_name, path) => {
    const res = await get(`https://bootible.dev${path}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("Location")).toBeNull();
  });
});

describe("account space forwarding", () => {
  it("sends the production host to the production API", async () => {
    const res = await get("https://bootible.dev/account");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://api.bootible.dev/account");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sends a Pages preview host to the staging API, without its query string", async () => {
    const res = await get("https://abc123.bootible-a2h.pages.dev/account?next=https://evil.example");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://api.staging.bootible.dev/account");
  });
});
