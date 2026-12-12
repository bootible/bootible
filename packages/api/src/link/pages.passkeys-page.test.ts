// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PasskeyRow, passkeysPage, signInPage } from "./pages";

// The API package is typed without the DOM (it runs in a Worker), so this names
// only the parts of jsdom's document the test touches.
interface PageNode {
  textContent: string | null;
  hidden: boolean;
  disabled: boolean;
  click(): void;
  querySelector(selector: string): PageNode | null;
}
interface Page {
  body: PageNode & { innerHTML: string };
  getElementById(id: string): PageNode | null;
  querySelector(selector: string): PageNode | null;
}
const document = (globalThis as unknown as { document: Page }).document;

function byId(id: string): PageNode {
  const node = document.getElementById(id);
  if (!node) throw new Error(`the page has no #${id}`);
  return node;
}
function one(selector: string): PageNode {
  const node = document.querySelector(selector);
  if (!node) throw new Error(`the page has no ${selector}`);
  return node;
}

type Answer = { status: number; body?: unknown };
type Call = { url: string; method: string; body: unknown };
type Prompt = { gives: unknown } | { stops: string };

/** Puts the page in the document and runs its script; see pages.passkey.test.ts. */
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
  if (prompt) {
    const ask = async () => {
      if ("stops" in prompt) throw Object.assign(new Error(prompt.stops), { name: prompt.stops });
      return { toJSON: () => prompt.gives };
    };
    vi.stubGlobal("PublicKeyCredential", {
      parseCreationOptionsFromJSON: (o: unknown) => ({ parsedCreation: o }),
    });
    vi.stubGlobal("navigator", { credentials: { create: ask } });
  }
  const went: string[] = [];
  vi.stubGlobal("location", { hash: "", assign: (to: string) => went.push(to) });
  new Function(script)();
  return { calls, went };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const ONE: PasskeyRow[] = [
  { id: "pk-1", name: null, synced: true, createdAt: "2026-12-12T19:17:51.530Z" },
];
const page = (passkeys = ONE, recent = true) =>
  passkeysPage("u@example.com", passkeys, recent, "n1");

describe("the passkeys page", () => {
  it("names the account and lists each passkey with when it was added", () => {
    const html = page([...ONE, { id: "pk-2", name: "Work phone", synced: false, createdAt: null }]);
    expect(html).toContain("<h1>Your passkeys</h1>");
    expect(html).toContain("<p>Signed in as u@example.com</p>");
    expect(html).toContain('<p class="name">Passkey</p>');
    expect(html).toContain("<p>Added 12 Dec 2026. Kept on your other devices too.</p>");
    expect(html).toContain('<p class="name">Work phone</p>');
    expect(html).toContain("<p>On one device only.</p>");
  });

  it("says so when the account has none", () => {
    const html = page([]);
    expect(html).toContain("<p>No passkeys yet.</p>");
    expect(html).not.toContain("<ul>");
  });

  it("escapes a passkey's name and id", () => {
    const html = page([{ id: 'a"b', name: "<b>x</b>", synced: true, createdAt: null }]);
    expect(html).toContain('data-passkey="a&quot;b"');
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
  });

  it("has one nonce'd script and no inline handlers", () => {
    const html = page();
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('<script nonce="n1">');
    expect(html).not.toMatch(/\son[a-z]+=/);
  });
});

describe("Add a passkey on the passkeys page", () => {
  it("shows the button on a phone that can make passkeys", () => {
    load(page(), [], { gives: {} });
    expect(byId("passkey-add").hidden).toBe(false);
    expect(byId("cannot").hidden).toBe(true);
  });

  it("says the browser can't, and keeps the button hidden, where it can't", () => {
    load(page(), [], null);
    expect(byId("passkey-add").hidden).toBe(true);
    expect(byId("cannot").hidden).toBe(false);
  });

  it("asks the server, then the phone, saves the passkey and shows the list again", async () => {
    const { calls, went } = load(
      page(),
      [{ status: 200, body: { challenge: "c1" } }, { status: 200 }],
      { gives: { id: "cred-1" } },
    );
    byId("passkey-add").click();
    await settle();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/auth/passkey/generate-register-options?authenticatorAttachment=platform",
      "POST /api/auth/passkey/verify-registration",
    ]);
    expect(calls[1]?.body).toEqual({ response: { id: "cred-1" } });
    expect(went).toEqual(["/passkeys"]);
  });

  it("says the phone already has one when the phone says so", async () => {
    const { went } = load(page(), [{ status: 200, body: {} }], { stops: "InvalidStateError" });
    byId("passkey-add").click();
    await settle();
    expect(byId("msg").textContent).toBe("This phone already has a passkey for bootible.");
    expect(byId("passkey-add").disabled).toBe(false);
    expect(went).toEqual([]);
  });

  it("says none was added when the phone's prompt is closed", async () => {
    load(page(), [{ status: 200, body: {} }], { stops: "NotAllowedError" });
    byId("passkey-add").click();
    await settle();
    expect(byId("msg").textContent).toBe("No passkey was added.");
  });

  it("offers to sign in again, not to add, when the sign-in is too old", () => {
    const html = page(ONE, false);
    expect(html).not.toContain('id="passkey-add"');
    expect(html).toContain("<p>To add a passkey, sign in again first.</p>");
    expect(html).toContain('<button type="button" class="primary" data-sign-out>Sign in again');
  });

  it("signs out and comes back to this page for Sign in again", async () => {
    const { calls, went } = load(page(ONE, false), [{ status: 200 }], { gives: {} });
    one("button.primary[data-sign-out]").click();
    await settle();
    expect(calls).toEqual([{ url: "/api/auth/sign-out", method: "POST", body: {} }]);
    expect(went).toEqual(["/passkeys"]);
  });
});

describe("Remove on the passkeys page", () => {
  const row = () => one('li[data-passkey="pk-1"]');
  const part = (selector: string): PageNode => {
    const node = row().querySelector(selector);
    if (!node) throw new Error(`the row has no ${selector}`);
    return node;
  };

  it("asks once more on the row before removing anything", () => {
    const { calls } = load(page(), [], { gives: {} });
    expect(part("[data-confirm]").hidden).toBe(true);
    part("[data-remove]").click();
    expect(part("[data-confirm]").hidden).toBe(false);
    expect(part("[data-remove]").hidden).toBe(true);
    expect(part("[data-confirm]").textContent).toContain("Remove this passkey?");
    expect(calls).toEqual([]);
  });

  it("puts the row back as it was for Keep it", () => {
    const { calls } = load(page(), [], { gives: {} });
    part("[data-remove]").click();
    part("[data-keep]").click();
    expect(part("[data-confirm]").hidden).toBe(true);
    expect(part("[data-remove]").hidden).toBe(false);
    expect(calls).toEqual([]);
  });

  it("removes that passkey for Yes, remove, and shows the list again", async () => {
    const { calls, went } = load(page(), [{ status: 200 }], { gives: {} });
    part("[data-remove]").click();
    part("[data-yes]").click();
    await settle();
    expect(calls).toEqual([
      { url: "/api/auth/passkey/delete-passkey", method: "POST", body: { id: "pk-1" } },
    ]);
    expect(went).toEqual(["/passkeys"]);
  });

  it("says it couldn't, and lets the person try again, when the server refuses", async () => {
    const { went } = load(page(), [{ status: 404 }], { gives: {} });
    part("[data-remove]").click();
    part("[data-yes]").click();
    await settle();
    expect(byId("msg").textContent).toBe("Couldn't remove that passkey. Try again.");
    expect(part("[data-yes]").disabled).toBe(false);
    expect(went).toEqual([]);
  });

  it("goes back to sign in when the sign-in has ended", async () => {
    const { went } = load(page(), [{ status: 401 }], { gives: {} });
    part("[data-remove]").click();
    part("[data-yes]").click();
    await settle();
    expect(went).toEqual(["/passkeys"]);
  });
});

describe("the sign-in page in front of the passkeys page", () => {
  it("comes back to the passkeys page, not to an approve page", () => {
    const html = signInPage("", [], "n1", "/passkeys");
    expect(html).toContain('data-next="/passkeys"');
  });

  it("still goes to the approve page when no other place is given", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(signInPage(id, [], "n1")).toContain(`data-next="/link/${id}"`);
  });
});
