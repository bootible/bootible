// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInPage } from "./pages";

const ID = "0123456789abcdef0123456789abcdef";

// The API package is typed without the DOM (it runs in a Worker), so this names
// only the parts of jsdom's document the test touches.
interface PageNode {
  textContent: string | null;
  innerHTML: string;
  value: string;
  getAttribute(name: string): string | null;
  click(): void;
  dispatchEvent(event: Event): boolean;
}
interface Page {
  body: PageNode;
  getElementById(id: string): PageNode | null;
  querySelector(selector: string): PageNode | null;
}
const document = (globalThis as unknown as { document: Page }).document;

function byId(id: string): PageNode {
  const node = document.getElementById(id);
  if (!node) throw new Error(`the page has no #${id}`);
  return node;
}

/** Puts the page's body in the document and runs its one inline script, as a phone would. */
function load(answer: { status: number; body?: unknown }): PageNode {
  const html = signInPage(ID, ["github"], "n1");
  const open = '<script nonce="n1">';
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf(open));
  const script = html.slice(html.indexOf(open) + open.length, html.indexOf("</script>"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      status: answer.status,
      ok: answer.status >= 200 && answer.status < 300,
      json: async () => answer.body ?? {},
    })),
  );
  new Function(script)();
  return byId("msg");
}

function submit(id: string): void {
  byId(id).dispatchEvent(new Event("submit", { cancelable: true }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("sign-in page script", () => {
  it("says to wait when sign-in is rate limited", async () => {
    const msg = load({ status: 429 });
    submit("email-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Too many tries. Wait a minute, then try again."),
    );
  });

  it("says to wait when the code step is rate limited", async () => {
    const msg = load({ status: 429 });
    submit("code-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Too many tries. Wait a minute, then try again."),
    );
  });

  it("says to wait when a provider button is rate limited", async () => {
    const msg = load({ status: 429 });
    document.querySelector("[data-provider]")?.click();
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Too many tries. Wait a minute, then try again."),
    );
  });

  it("says it couldn't reach bootible on a server error", async () => {
    const msg = load({ status: 500 });
    submit("email-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Couldn't reach bootible. Check your connection and try again."),
    );
  });

  it("says it couldn't reach bootible when the code step has a server error", async () => {
    const msg = load({ status: 503 });
    submit("code-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Couldn't reach bootible. Check your connection and try again."),
    );
  });

  it("says the details are wrong on 401", async () => {
    const msg = load({ status: 401 });
    submit("email-form");
    await vi.waitFor(() => expect(msg.textContent).toBe("That email or password isn't right."));
  });

  it("says the code didn't match on 401 at the code step", async () => {
    const msg = load({ status: 401 });
    submit("code-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("That code didn't match. Try the next one your app shows."),
    );
  });

  it("takes a backup code in place of the authenticator code", async () => {
    load({ status: 200 });
    byId("code-switch").click();
    expect(byId("code-label").textContent).toBe("Backup code");
    expect(byId("code-switch").textContent).toBe("Use my authenticator app");
    expect(byId("code").getAttribute("maxlength")).toBeNull();
    expect(byId("code").getAttribute("inputmode")).toBe("text");
    byId("code").value = " abcde-fghij ";
    submit("code-form");
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe("/api/auth/two-factor/verify-backup-code");
    expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({
      code: "abcde-fghij",
      trustDevice: false,
    });
  });

  it("goes back to the authenticator code", async () => {
    load({ status: 200 });
    byId("code-switch").click();
    byId("code-switch").click();
    expect(byId("code-label").textContent).toBe("6-digit code");
    expect(byId("code-switch").textContent).toBe("Use a backup code");
    expect(byId("code").getAttribute("maxlength")).toBe("6");
    byId("code").value = "123456";
    submit("code-form");
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("/api/auth/two-factor/verify-totp");
  });

  it("says a backup code didn't match on 401", async () => {
    const msg = load({ status: 401 });
    byId("code-switch").click();
    submit("code-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("That backup code didn't match. Each code works once."),
    );
  });

  it("still asks for the email link on 403", async () => {
    const msg = load({ status: 403 });
    submit("email-form");
    await vi.waitFor(() =>
      expect(msg.textContent).toBe("Check your email for the link we sent, then sign in again."),
    );
  });
});
