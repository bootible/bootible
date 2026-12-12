// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvePage, signInPage } from "./pages";

const ID = "0123456789abcdef0123456789abcdef";

// The API package is typed without the DOM (it runs in a Worker), so this names
// only the parts of jsdom's document the test touches.
interface PageNode {
  textContent: string | null;
  innerHTML: string;
  hidden: boolean;
  disabled: boolean;
  click(): void;
}
interface Page {
  body: PageNode;
  getElementById(id: string): PageNode | null;
  querySelector(selector: string): PageNode | null;
}
const document = (globalThis as unknown as { document: Page }).document;
const storage = (globalThis as unknown as { sessionStorage: Storage }).sessionStorage;

function byId(id: string): PageNode {
  const node = document.getElementById(id);
  if (!node) throw new Error(`the page has no #${id}`);
  return node;
}

type Answer = { status: number; body?: unknown };
type Call = { url: string; method: string; body: unknown };

/** What the phone's passkey prompt does: gives a passkey, or stops with a named error. */
type Prompt = { gives: unknown } | { stops: string };

/**
 * Puts a page's body in the document and runs its inline script. `answers` are
 * what the server says to each call in turn; `prompt` is the phone, or null for
 * a phone that cannot use passkeys.
 */
function load(html: string, answers: Answer[], prompt: Prompt | null) {
  const open = '<script nonce="n1">';
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf(open));
  const script = html.slice(html.indexOf(open) + open.length, html.indexOf("</script>"));
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        body: init.body ? JSON.parse(init.body) : undefined,
      });
      const answer = answers[calls.length - 1] ?? { status: 500 };
      return {
        status: answer.status,
        ok: answer.status >= 200 && answer.status < 300,
        json: async () => answer.body ?? {},
      };
    }),
  );
  const asked: unknown[] = [];
  const ask = async (options: unknown) => {
    asked.push(options);
    if (!prompt) throw new Error("no prompt");
    if ("stops" in prompt) throw Object.assign(new Error(prompt.stops), { name: prompt.stops });
    return { toJSON: () => prompt.gives };
  };
  if (prompt) {
    vi.stubGlobal("PublicKeyCredential", {
      parseRequestOptionsFromJSON: (o: unknown) => ({ parsedRequest: o }),
      parseCreationOptionsFromJSON: (o: unknown) => ({ parsedCreation: o }),
    });
    vi.stubGlobal("navigator", { credentials: { get: ask, create: ask } });
  }
  const went: string[] = [];
  vi.stubGlobal("location", { hash: "", assign: (to: string) => went.push(to) });
  new Function(script)();
  return { calls, asked, went };
}

/** Lets the page's chain of promises run to its end. */
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  storage.clear();
});

describe("Use a passkey on the sign-in page", () => {
  const page = () => signInPage(ID, [], "n1");

  it("is in the page, hidden until the script finds the phone can use one", () => {
    expect(page()).toContain('<button type="button" id="passkey" hidden>Use a passkey</button>');
  });

  it("stays hidden on a phone that cannot use passkeys", () => {
    load(page(), [], null);
    expect(byId("passkey").hidden).toBe(true);
  });

  it("is shown on a phone that can", () => {
    load(page(), [], { gives: {} });
    expect(byId("passkey").hidden).toBe(false);
  });

  it("asks the server, then the phone, then signs in and opens the approve page", async () => {
    const { calls, asked, went } = load(
      page(),
      [{ status: 200, body: { challenge: "c1" } }, { status: 200 }],
      { gives: { id: "cred-1" } },
    );
    byId("passkey").click();
    await settle();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/auth/passkey/generate-authenticate-options",
      "POST /api/auth/passkey/verify-authentication",
    ]);
    expect(asked).toEqual([{ publicKey: { parsedRequest: { challenge: "c1" } } }]);
    expect(calls[1]?.body).toEqual({ response: { id: "cred-1" } });
    expect(went).toEqual([`/link/${ID}`]);
    expect(storage.getItem("bootible-passkey-used")).toBe("1");
  });

  it("says so, and lets the person try again, when the phone's prompt is closed", async () => {
    const { calls, went } = load(page(), [{ status: 200, body: {} }], { stops: "NotAllowedError" });
    byId("passkey").click();
    await settle();
    expect(byId("msg").textContent).toBe("No passkey was used. Try again, or sign in another way.");
    expect(byId("passkey").disabled).toBe(false);
    expect(calls).toHaveLength(1);
    expect(went).toEqual([]);
  });

  it("says bootible doesn't know a passkey the server refuses", async () => {
    const { went } = load(page(), [{ status: 200, body: {} }, { status: 401 }], { gives: {} });
    byId("passkey").click();
    await settle();
    expect(byId("msg").textContent).toBe(
      "bootible doesn't know that passkey. Sign in another way.",
    );
    expect(went).toEqual([]);
    expect(storage.getItem("bootible-passkey-used")).toBeNull();
  });

  it("says to wait when the server is limiting tries", async () => {
    load(page(), [{ status: 429 }], { gives: {} });
    byId("passkey").click();
    await settle();
    expect(byId("msg").textContent).toBe("Too many tries. Wait a minute, then try again.");
  });

  it("blames the connection, not the passkey, for a server fault", async () => {
    load(page(), [{ status: 200, body: {} }, { status: 500 }], { gives: {} });
    byId("passkey").click();
    await settle();
    expect(byId("msg").textContent).toBe(
      "Couldn't reach bootible. Check your connection and try again.",
    );
  });
});

describe("Add a passkey on the approve page", () => {
  const page = (offer = true) =>
    approvePage(ID, "7K3Q", "n1", "u@example.com", offer ? "here" : "none");
  const allow = () => (document.querySelector('[data-allow="true"]') as PageNode).click();
  const refuse = () => (document.querySelector('[data-allow="false"]') as PageNode).click();

  it("is left out of the page when no offer is asked for", () => {
    expect(page(false)).not.toContain('id="passkey-offer"');
    expect(page(false)).not.toContain("Add a passkey</button>");
  });

  it("is a link to the account space's passkeys for a sign-in too old to add one here", async () => {
    const html = approvePage(ID, "7K3Q", "n1", "u@example.com", "page");
    expect(html).toContain('<a class="button primary" href="/account#passkeys">Add a passkey</a>');
    expect(html).not.toContain('id="passkey-add"');
    load(html, [{ status: 200 }], { gives: {} });
    allow();
    await settle();
    expect(byId("passkey-offer").hidden).toBe(false);
  });

  it("is in the page, hidden, for a recent sign-in", () => {
    const html = page();
    expect(html).toContain('<div id="passkey-offer" hidden');
    expect(html).toContain("Skip the password next time?");
    expect(html).toContain('id="passkey-add">Add a passkey</button>');
  });

  it("is offered once the device is allowed", async () => {
    load(page(), [{ status: 200 }], { gives: {} });
    expect(byId("passkey-offer").hidden).toBe(true);
    allow();
    await settle();
    expect(byId("result").textContent).toBe("Allowed. You can put your phone down.");
    expect(byId("passkey-offer").hidden).toBe(false);
  });

  it("is not offered when the device is refused", async () => {
    load(page(), [{ status: 200 }], { gives: {} });
    refuse();
    await settle();
    expect(byId("result").textContent).toBe("Not allowed. Nothing was shared.");
    expect(byId("passkey-offer").hidden).toBe(true);
  });

  it("is not offered when the code had run out", async () => {
    load(page(), [{ status: 410 }], { gives: {} });
    allow();
    await settle();
    expect(byId("passkey-offer").hidden).toBe(true);
  });

  it("is not offered on a phone that cannot make passkeys", async () => {
    load(page(), [{ status: 200 }], null);
    allow();
    await settle();
    expect(byId("passkey-offer").hidden).toBe(true);
  });

  it("is not offered to a person who just signed in with a passkey", async () => {
    storage.setItem("bootible-passkey-used", "1");
    load(page(), [{ status: 200 }], { gives: {} });
    allow();
    await settle();
    expect(byId("passkey-offer").hidden).toBe(true);
  });

  it("asks the server, then the phone, then saves the passkey and says so", async () => {
    const { calls, asked } = load(
      page(),
      [{ status: 200 }, { status: 200, body: { challenge: "c2" } }, { status: 200 }],
      { gives: { id: "cred-2" } },
    );
    allow();
    await settle();
    byId("passkey-add").click();
    await settle();
    expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/auth/passkey/generate-register-options?authenticatorAttachment=platform",
      "POST /api/auth/passkey/verify-registration",
    ]);
    expect(asked).toEqual([{ publicKey: { parsedCreation: { challenge: "c2" } } }]);
    expect(calls[2]?.body).toEqual({ response: { id: "cred-2" } });
    expect(byId("passkey-offer").hidden).toBe(true);
    expect(byId("passkey-done").hidden).toBe(false);
    expect(byId("passkey-done").textContent).toBe(
      "Passkey added. Next time, choose Use a passkey.",
    );
  });

  it("says the phone already has one when the phone says so", async () => {
    load(page(), [{ status: 200 }, { status: 200, body: {} }], { stops: "InvalidStateError" });
    allow();
    await settle();
    byId("passkey-add").click();
    await settle();
    expect(byId("passkey-msg").textContent).toBe("This phone already has a passkey for bootible.");
  });

  it("says none was added, and lets the person try again, when the prompt is closed", async () => {
    load(page(), [{ status: 200 }, { status: 200, body: {} }], { stops: "NotAllowedError" });
    allow();
    await settle();
    byId("passkey-add").click();
    await settle();
    expect(byId("passkey-msg").textContent).toBe("No passkey was added.");
    expect(byId("passkey-add").disabled).toBe(false);
    expect(byId("passkey-done").hidden).toBe(true);
  });

  it("says to sign in again when the server finds the sign-in too old", async () => {
    load(page(), [{ status: 200 }, { status: 403 }], { gives: {} });
    allow();
    await settle();
    byId("passkey-add").click();
    await settle();
    expect(byId("passkey-msg").textContent).toBe("Sign in again to add a passkey.");
  });
});
