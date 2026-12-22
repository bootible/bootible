// @vitest-environment jsdom
import { createKeyMaterial, encryptSecrets, type KeyMaterial } from "@bootible/core/cloud-crypto";
import {
  type LinkKeyPair,
  newLinkKeyPair,
  openFilesFromLink,
  openFromLink,
} from "@bootible/core/link-secrets";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { approvePage, signInPage } from "../pages";
import { installUnlock, type PhonePage, type PhoneWindow } from "./page";
import { handheldKey, keyStore } from "./passwords";

// The phone's second step (design-web-signin.md, choice B): after "Yes, allow",
// the sync passphrase opens the saved passwords and they go to the handheld
// locked for its one-time key. Real keys and real sealing; only the network is
// stood in for.

const ID = "0123456789abcdef0123456789abcdef";
const PASSPHRASE = "four quiet words here";
const ALLOWED = "Allowed. You can put your phone down.";

interface El {
  hidden: boolean;
  textContent: string | null;
  value: string;
  innerHTML: string;
  click(): void;
  dispatchEvent(event: Event): boolean;
}
const dom = (
  globalThis as unknown as { document: { body: El; getElementById(id: string): El | null } }
).document;
const doc = dom as unknown as PhonePage;
const win = globalThis as unknown as PhoneWindow & {
  sessionStorage: Storage;
  location: { hash: string };
};
const el = (id: string): El => {
  const found = dom.getElementById(id);
  if (!found) throw new Error(`the page has no #${id}`);
  return found;
};

let material: KeyMaterial;
let dek: Uint8Array;
let handheld: LinkKeyPair;

beforeAll(async () => {
  // Small Argon2id numbers: the test proves the steps, not the cost.
  const made = await createKeyMaterial(PASSPHRASE, {
    memorySize: 1024,
    iterations: 1,
    parallelism: 1,
  });
  material = made.material;
  dek = made.dek;
  handheld = await newLinkKeyPair();
});

interface Account {
  keys?: "none" | "fault";
  profiles?: Record<string, Record<string, string> | null>;
  deleted?: string[];
  secrets?: number;
  /** Kept files by id, newest first; "fault" when the list can't be read. */
  files?: Record<string, { name: string; key: string }> | "fault";
}

/** The API as the phone's page calls it. Records every call. */
async function api(account: Account = {}) {
  const calls: { url: string; method: string; body: string }[] = [];
  const left: unknown[] = [];
  const rows: Record<string, string | null> = {};
  for (const [id, secrets] of Object.entries(account.profiles ?? {})) {
    rows[id] = secrets ? await encryptSecrets(dek, secrets) : null;
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchFake = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: String(init.body ?? "") });
    if (url === "/api/keys") {
      if (account.keys === "none") return json({ error: "not-found" }, 404);
      if (account.keys === "fault") return json({}, 500);
      return json({
        kdf: "argon2id",
        params_json: JSON.stringify(material.params),
        passphrase_salt: material.passphraseSalt,
        recovery_salt: material.recoverySalt,
        wrapped_by_passphrase: material.wrappedByPassphrase,
        wrapped_by_recovery: material.wrappedByRecovery,
        updated_at: 1,
      });
    }
    if (url === "/api/profiles") {
      return json({
        profiles: Object.keys(rows).map((id) => ({
          id,
          deleted: account.deleted?.includes(id) ? 1 : 0,
        })),
      });
    }
    if (url.startsWith("/api/profiles/")) {
      return json({ id: url.slice(14), secrets_enc: rows[decodeURIComponent(url.slice(14))] });
    }
    if (url === "/api/files") {
      if (account.files === "fault") return json({}, 500);
      const kept = Object.entries(account.files ?? {});
      return json({
        files: await Promise.all(
          kept.map(async ([id, info], at) => ({
            id,
            info_enc: await encryptSecrets(dek, { ...info, sha256: "00" }),
            updated_at: kept.length - at,
          })),
        ),
      });
    }
    if (url === `/api/link/${ID}/secrets`) {
      left.push(JSON.parse(String(init.body)));
      return json({ ok: true }, account.secrets ?? 200);
    }
    return json({}, 404);
  }) as unknown as typeof fetch;
  return { calls, left, fetch: fetchFake };
}

/** The approve page as a phone has it once "Yes, allow" has gone through. */
function open(net: { fetch: typeof fetch }, hash?: string, app = false): string[] {
  const asker = app ? ({ client: "android", device: "AYN Thor" } as const) : null;
  const html = approvePage(ID, "7KQ2", "n1", "u@example.com", "none", asker);
  dom.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  win.location.hash = hash ?? `#k=${handheld.publicKey}`;
  const finished: string[] = [];
  const phone: PhoneWindow = {
    location: win.location,
    sessionStorage: win.sessionStorage,
    fetch: net.fetch,
    setTimeout: (run, ms) => setTimeout(run, ms),
  };
  installUnlock(phone, doc);
  phone.bootibleUnlock?.((text) => finished.push(text), ALLOWED);
  return finished;
}

const settle = (check: () => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const again = () => {
      try {
        check();
        resolve();
      } catch (error) {
        if (Date.now() - started > 4000) reject(error);
        else setTimeout(again, 10);
      }
    };
    again();
  });

function send(passphrase: string): void {
  el("passphrase").value = passphrase;
  el("unlock").dispatchEvent(new Event("submit", { cancelable: true }));
}

afterEach(() => {
  dom.body.innerHTML = "";
  win.sessionStorage.clear();
  win.location.hash = "";
});

describe("the phone's saved passwords step", () => {
  it("asks, then sends every profile's Sunshine password locked for the handheld", async () => {
    const net = await api({
      profiles: {
        deck: { sunshinePass: "correct horse" },
        ally: { sunshinePass: "battery staple", acctPass: "windows", wifiPass: "wifi" },
        plain: null,
      },
    });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    expect(el("question").hidden).toBe(true);
    expect(finished).toEqual([]);

    send(PASSPHRASE);
    await settle(() =>
      expect(finished).toEqual([
        "Allowed, with your saved passwords. You can put your phone down.",
      ]),
    );
    expect(el("unlock").hidden).toBe(true);
    expect(el("passphrase").value).toBe("");

    expect(net.left).toHaveLength(1);
    expect(await openFromLink(handheld.privateKey, ID, net.left[0])).toEqual({
      deck: { sunshinePass: "correct horse" },
      ally: { sunshinePass: "battery staple" },
    });
  });

  it("never sends the passphrase or a password anywhere", async () => {
    const net = await api({ profiles: { deck: { sunshinePass: "correct horse" } } });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    const sent = JSON.stringify(net.calls);
    expect(sent).not.toContain(PASSPHRASE);
    expect(sent).not.toContain("correct horse");
    expect(sent).not.toContain("windows");
  });

  it("says so for a wrong passphrase and lets the person try again", async () => {
    const net = await api({ profiles: { deck: { sunshinePass: "correct horse" } } });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send("not the passphrase");
    await settle(() =>
      expect(el("unlock-msg").textContent).toBe(
        "That passphrase didn't open your passwords. Try again.",
      ),
    );
    expect(el("passphrase").value).toBe("");
    expect(finished).toEqual([]);
    expect(net.left).toEqual([]);

    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    expect(net.left).toHaveLength(1);
  });

  it("tells the handheld nothing is coming when the person presses Not now", async () => {
    const net = await api({ profiles: { deck: { sunshinePass: "correct horse" } } });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    el("unlock-skip").click();
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(net.left).toEqual([{ none: true }]);
  });

  it("says so when no profile holds a saved password", async () => {
    const net = await api({
      profiles: { plain: null, gone: { sunshinePass: "old" } },
      deleted: ["gone"],
    });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    expect(finished[0]).toContain("None of your profiles has a saved password");
    expect(net.left).toEqual([{ none: true }]);
  });

  it("does not ask an account with no sync key", async () => {
    const net = await api({ keys: "none" });
    const finished = open(net);
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(el("unlock").hidden).toBe(true);
    expect(net.left).toEqual([{ none: true }]);
  });

  it("does not turn a fault reading the key into a dead end", async () => {
    const net = await api({ keys: "fault" });
    const finished = open(net);
    await settle(() => expect(finished).toEqual([ALLOWED]));
  });

  it("does not ask when the QR code carried no key, or a damaged one", async () => {
    for (const hash of ["", "#k=short", `#k=${handheld.publicKey.slice(0, 86)}!`]) {
      const net = await api({ profiles: { deck: { sunshinePass: "x" } } });
      const finished = open(net, hash);
      await settle(() => expect(finished).toEqual([ALLOWED]));
      expect(net.calls.some((call) => call.url === "/api/keys")).toBe(false);
    }
  });

  it("says the handheld stopped waiting when the bundle arrives too late", async () => {
    const net = await api({ profiles: { deck: { sunshinePass: "x" } }, secrets: 404 });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    expect(finished[0]).toContain("had stopped waiting");
  });

  it("treats a bundle the server already holds as sent", async () => {
    const net = await api({ profiles: { deck: { sunshinePass: "x" } }, secrets: 409 });
    const finished = open(net);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send(PASSPHRASE);
    await settle(() => expect(finished[0]).toContain("with your saved passwords"));
  });
});

describe("the handheld's key on the phone", () => {
  it("is read from the address the QR code opened", () => {
    expect(handheldKey(`#k=${handheld.publicKey}`, null)).toBe(handheld.publicKey);
    expect(handheldKey(`#x=1&k=${handheld.publicKey}&y=2`, null)).toBe(handheld.publicKey);
    expect(handheldKey("", null)).toBeNull();
    expect(handheldKey("#k=nope", "also nope")).toBeNull();
  });

  it("survives signing in, which reloads the page without it", async () => {
    // The sign-in page keeps it in the tab as soon as it opens.
    const html = signInPage(ID, [], "n1");
    dom.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
    win.location.hash = `#k=${handheld.publicKey}`;
    const open = '<script nonce="n1">';
    new Function(html.slice(html.indexOf(open) + open.length, html.indexOf("</script>")))();
    expect(win.sessionStorage.getItem(keyStore(ID))).toBe(handheld.publicKey);

    // The approve page then has no # of its own.
    const net = await api({ profiles: { deck: { sunshinePass: "correct horse" } } });
    const finished = [] as string[];
    dom.body.innerHTML = "";
    const page = approvePage(ID, "7KQ2", "n1");
    dom.body.innerHTML = page.slice(page.indexOf("<body>") + 6, page.indexOf("<script"));
    win.location.hash = "";
    const phone: PhoneWindow = {
      location: win.location,
      sessionStorage: win.sessionStorage,
      fetch: net.fetch,
      setTimeout: (run, ms) => setTimeout(run, ms),
    };
    installUnlock(phone, doc);
    phone.bootibleUnlock?.((text) => finished.push(text), ALLOWED);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    // Used once: it is not left in the tab.
    expect(win.sessionStorage.getItem(keyStore(ID))).toBeNull();
  });
});

describe("the phone's saved files step, for the bootible app on a handheld", () => {
  const KEY_A = "a1".repeat(32);
  const KEY_B = "b2".repeat(32);
  const kept = {
    "cocoon-1": { name: "top.png", key: KEY_A },
    "apk-emudeck": { name: "EmuDeck.apk", key: KEY_B },
  };

  it("asks, then sends every kept file's name and key locked for the handheld", async () => {
    const net = await api({ files: kept });
    const finished = open(net, undefined, true);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    expect(dom.body.innerHTML).toContain("Send your saved files too?");
    expect(finished).toEqual([]);

    send(PASSPHRASE);
    await settle(() =>
      expect(finished).toEqual(["Allowed, with your saved files. You can put your phone down."]),
    );
    expect(net.left).toHaveLength(1);
    expect(await openFilesFromLink(handheld.privateKey, ID, net.left[0])).toEqual(kept);
    const sent = JSON.stringify(net.calls);
    expect(sent).not.toContain(PASSPHRASE);
    expect(sent).not.toContain(KEY_A);
    expect(sent).not.toContain("top.png");
    // The setup page's passwords are not this step's business.
    expect(net.calls.some((c) => c.url.startsWith("/api/profiles"))).toBe(false);
  });

  it("does not ask an account that keeps no files", async () => {
    const net = await api({ files: {} });
    const finished = open(net, undefined, true);
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(el("unlock").hidden).toBe(true);
    expect(net.left).toEqual([{ none: true }]);
  });

  it("does not ask when the list of files can't be read", async () => {
    const net = await api({ files: "fault" });
    const finished = open(net, undefined, true);
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(net.left).toEqual([{ none: true }]);
  });

  it("does not ask for an app that showed no key", async () => {
    const net = await api({ files: kept });
    const finished = open(net, "", true);
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(net.left).toEqual([{ none: true }]);
    expect(net.calls.some((c) => c.url === "/api/files")).toBe(false);
  });

  it("says so for a wrong passphrase and lets the person try again", async () => {
    const net = await api({ files: kept });
    const finished = open(net, undefined, true);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send("not the passphrase");
    await settle(() =>
      expect(el("unlock-msg").textContent).toBe(
        "That passphrase didn't open your files. Try again.",
      ),
    );
    expect(finished).toEqual([]);
    expect(net.left).toEqual([]);
    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    expect(await openFilesFromLink(handheld.privateKey, ID, net.left[0])).toEqual(kept);
  });

  it("leaves the oldest files out when there are more than one bundle holds", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 150 }, (_, at) => [
        `cocoon-${String(at).padStart(3, "0")}`,
        { name: `picture-${at}.png`, key: KEY_A },
      ]),
    );
    const net = await api({ files: many });
    const finished = open(net, undefined, true);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    send(PASSPHRASE);
    await settle(() => expect(finished).toHaveLength(1));
    const opened = await openFilesFromLink(handheld.privateKey, ID, net.left[0]);
    const ids = Object.keys(opened ?? {});
    expect(ids.length).toBeGreaterThan(20);
    expect(ids.length).toBeLessThan(150);
    expect(ids).toEqual(Object.keys(many).slice(0, ids.length));
  });

  it("ends with nothing sent on Not now", async () => {
    const net = await api({ files: kept });
    const finished = open(net, undefined, true);
    await settle(() => expect(el("unlock").hidden).toBe(false));
    el("unlock-skip").click();
    await settle(() => expect(finished).toEqual([ALLOWED]));
    expect(net.left).toEqual([{ none: true }]);
  });
});
