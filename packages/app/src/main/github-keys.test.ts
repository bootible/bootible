import { describe, expect, it, vi } from "vitest";
import { fetchGithubKeys } from "./github-keys";

const reply = (status: number, body = ""): typeof fetch =>
  vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe("fetchGithubKeys: a failed lookup is never 'no keys'", () => {
  it("returns the key lines for a user that has some", async () => {
    const get = reply(200, "ssh-ed25519 AAAA one\n\nnot a key\necdsa-sha2-nistp256 BBBB two\n");
    expect(await fetchGithubKeys("octocat", get)).toEqual({
      ok: true,
      keys: ["ssh-ed25519 AAAA one", "ecdsa-sha2-nistp256 BBBB two"],
    });
    expect(get).toHaveBeenCalledWith("https://github.com/octocat.keys");
  });

  it("an account with no keys is an empty list", async () => {
    expect(await fetchGithubKeys("nokeys", reply(200, ""))).toEqual({ ok: true, keys: [] });
  });

  it("a name GitHub does not know is told apart from an account with no keys", async () => {
    expect(await fetchGithubKeys("nobody", reply(404))).toEqual({
      ok: true,
      keys: [],
      notFound: true,
    });
  });

  it("GitHub erroring is a failure, with the raw status kept as detail", async () => {
    const result = await fetchGithubKeys("octocat", reply(503));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toMatch(/Couldn't reach GitHub/);
      expect(result.error.detail).toBe("GitHub answered HTTP 503");
    }
  });

  it("being offline is a failure, not an empty list", async () => {
    const get = vi.fn(async () => {
      throw new Error("fetch failed");
    }) as unknown as typeof fetch;
    const result = await fetchGithubKeys("octocat", get);
    expect(result).toEqual({
      ok: false,
      error: { message: expect.stringMatching(/Check your connection/), detail: "fetch failed" },
    });
  });

  it("strips anything outside GitHub's username characters, and asks nothing for a blank name", async () => {
    const get = reply(200, "");
    await fetchGithubKeys(" octo/../cat ", get);
    expect(get).toHaveBeenCalledWith("https://github.com/octocat.keys");
    const unused = reply(200, "");
    expect(await fetchGithubKeys("  ", unused)).toEqual({ ok: true, keys: [] });
    expect(unused).not.toHaveBeenCalled();
  });
});
