import type { GithubKeysResult } from "@bootible/core";

const LOOKUP_FAILED =
  "Couldn't reach GitHub to look up the keys. Check your connection, then try again.";

/**
 * Fetch a user's public SSH keys from github.com/<user>.keys (the ssh-import-id
 * endpoint). The username is sanitised to GitHub's charset.
 *
 * "No keys", "no such account" and "couldn't find out" are different answers:
 * an account that has no keys is `{ ok: true, keys: [] }`; a name GitHub does not
 * know (404) adds `notFound`; a lookup that failed (offline, GitHub erroring) is
 * `{ ok: false, error }`, so the editor can say so and offer a retry instead of
 * showing "0 keys".
 */
export async function fetchGithubKeys(
  user: string,
  get: typeof fetch = fetch,
): Promise<GithubKeysResult> {
  const name = (user ?? "").trim().replace(/[^A-Za-z0-9-]/g, "");
  if (!name) return { ok: true, keys: [] };
  try {
    const res = await get(`https://github.com/${name}.keys`);
    if (res.status === 404) return { ok: true, keys: [], notFound: true };
    if (!res.ok) {
      return {
        ok: false,
        error: { message: LOOKUP_FAILED, detail: `GitHub answered HTTP ${res.status}` },
      };
    }
    const text = await res.text();
    return {
      ok: true,
      keys: text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^(ssh-|ecdsa-|sk-)/.test(line)),
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        message: LOOKUP_FAILED,
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
