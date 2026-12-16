// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { SshAccessEditor } from "./SshAccessEditor";

const get = <T extends Element>(r: Element, s: string): T => {
  const el = r.querySelector<T>(s);
  if (!el) throw new Error(`element not found: ${s}`);
  return el;
};
const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));
const hostKeys = [
  {
    id: "id_ed25519.pub",
    label: "gavin@desk",
    type: "ssh-ed25519",
    publicKey: "ssh-ed25519 AAA gavin@desk",
  },
];
const empty = { hostKeyIds: [], pastedKeys: [] };

describe("SshAccessEditor", () => {
  it("shows host-key discovery only when host keys are available", () => {
    expect(
      SshAccessEditor({ hostKeys: [], value: empty, onChange: vi.fn() }).querySelector(
        "[data-field=hostkeys]",
      ),
    ).toBeNull();
    const withHost = SshAccessEditor({ hostKeys, value: empty, onChange: vi.fn() });
    expect(withHost.querySelector("[data-field=hostkeys]")).not.toBeNull();
  });

  it("toggling a host key emits its id", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys, value: empty, onChange });
    const cb = get<HTMLInputElement>(root, "[data-hostkey='id_ed25519.pub']");
    cb.checked = true;
    fire(cb, "change");
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ hostKeyIds: ["id_ed25519.pub"] }),
    );
  });

  it("lists a loaded setup's keys apart from this computer's", () => {
    const other = { ...hostKeys[0], id: "other", label: "gavin@laptop", elsewhere: true };
    const root = SshAccessEditor({
      hostKeys: [...hostKeys, other] as typeof hostKeys,
      value: { hostKeyIds: ["other"], pastedKeys: [] },
      onChange: vi.fn(),
    });
    expect(get(root, "[data-field=otherkeys] legend").textContent).toBe("From another computer");
    expect(get<HTMLInputElement>(root, "[data-field=otherkeys] input").checked).toBe(true);
    expect(root.querySelectorAll("[data-field=hostkeys] input")).toHaveLength(1);
    expect(get(root, ".ssh-preview-item").textContent).toContain("from another computer");
  });

  it("asks for the keys again when a setup only has their names, until one is chosen", () => {
    const onNamesChecked = vi.fn();
    const show = () =>
      SshAccessEditor({
        hostKeys,
        keyNames: ["id_rsa.pub"],
        value: empty,
        onChange: vi.fn(),
        onNamesChecked,
      });
    const root = show();
    expect(get(root, "[data-field=key-names]").textContent).toContain("id_rsa.pub");
    const cb = get<HTMLInputElement>(root, "[data-hostkey='id_ed25519.pub']");
    cb.checked = true;
    fire(cb, "change");
    expect(root.querySelector("[data-field=key-names]")).toBeNull();
    get<HTMLButtonElement>(show(), "[data-field=key-names] button").click();
    expect(onNamesChecked).toHaveBeenCalledTimes(2);
  });

  it("emits the GitHub username live (input) but only fetches on blur (change)", () => {
    const onChange = vi.fn();
    const onGithubUser = vi.fn();
    const root = SshAccessEditor({ hostKeys: [], value: empty, onChange, onGithubUser });
    const input = get<HTMLInputElement>(root, "[data-field=github]");
    input.value = "octocat";
    fire(input, "input");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ githubUser: "octocat" }));
    expect(onGithubUser).not.toHaveBeenCalled(); // not on keystroke
    fire(input, "change");
    expect(onGithubUser).toHaveBeenCalledWith("octocat"); // on blur/Enter
  });

  it("splits pasted keys into lines", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys: [], value: empty, onChange });
    const ta = get<HTMLTextAreaElement>(root, "[data-field=paste]");
    ta.value = "ssh-ed25519 AAA a\n\nssh-rsa BBB b\n";
    fire(ta, "input");
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ pastedKeys: ["ssh-ed25519 AAA a", "ssh-rsa BBB b"] }),
    );
  });

  it("shows a port field only when showPort is set", () => {
    expect(
      SshAccessEditor({ hostKeys: [], value: empty, onChange: vi.fn() }).querySelector(
        "[data-field=port]",
      ),
    ).toBeNull();
    expect(
      SshAccessEditor({
        hostKeys: [],
        value: { ...empty, port: 22 },
        showPort: true,
        onChange: vi.fn(),
      }).querySelector("[data-field=port]"),
    ).not.toBeNull();
  });
});

describe("SshAccessEditor: labels, plurals and the resulting keys", () => {
  const text = (r: Element, s: string) => get(r, s).textContent ?? "";

  it("labels every input", () => {
    const root = SshAccessEditor({
      hostKeys,
      value: { ...empty, port: 22 },
      showPort: true,
      onChange: vi.fn(),
    });
    for (const field of ["github", "paste", "port"]) {
      const control = get<HTMLElement>(root, `[data-field=${field}]`);
      expect(root.querySelector(`label[for="${control.id}"]`)?.textContent).not.toBe("");
    }
    expect(get(root, "[data-field=hostkeys]").tagName).toBe("FIELDSET");
    expect(text(root, "[data-field=hostkeys] legend")).toBe("From this computer");
  });

  it("says SSH is off with no keys, and hides the preview", () => {
    const root = SshAccessEditor({ hostKeys, value: empty, onChange: vi.fn() });
    expect(text(root, "[data-field=summary]")).toBe("SSH is off. Add a key below to turn it on.");
    expect(get<HTMLElement>(root, "[data-field=preview]").hidden).toBe(true);
  });

  it("pluralises properly: 1 key, 2 keys (finding 74)", () => {
    const one = SshAccessEditor({
      hostKeys,
      value: { hostKeyIds: ["id_ed25519.pub"], pastedKeys: [] },
      onChange: vi.fn(),
    });
    expect(text(one, "[data-field=summary]")).toBe("SSH will be on: 1 key.");
    const two = SshAccessEditor({
      hostKeys,
      value: { hostKeyIds: ["id_ed25519.pub"], pastedKeys: ["ssh-rsa BBB b@laptop"] },
      onChange: vi.fn(),
    });
    expect(text(two, "[data-field=summary]")).toBe("SSH will be on: 2 keys.");
    expect(two.textContent).not.toContain("(s)");
  });

  it("previews the authorised keys: a count, and a folded list naming each source", () => {
    const root = SshAccessEditor({
      hostKeys,
      value: {
        hostKeyIds: ["id_ed25519.pub"],
        pastedKeys: ["ssh-rsa BBBBCCCCDDDD b@laptop"],
        githubUser: "octocat",
      },
      githubKeyCount: 2,
      onChange: vi.fn(),
    });
    const preview = get<HTMLDetailsElement>(root, "[data-field=preview]");
    expect(preview.tagName).toBe("DETAILS");
    expect(preview.open).toBe(false);
    expect(text(preview, "summary")).toBe("Authorised keys: 4 keys will be able to sign in");
    expect([...preview.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "gavin@desk (ssh-ed25519), from this computer",
      "b@laptop (ssh-rsa), pasted",
      "2 keys from github.com/octocat",
    ]);
  });

  it("keeps the preview in step as keys are ticked and pasted", () => {
    const root = SshAccessEditor({ hostKeys, value: empty, onChange: vi.fn() });
    const cb = get<HTMLInputElement>(root, "[data-hostkey='id_ed25519.pub']");
    cb.checked = true;
    fire(cb, "change");
    const ta = get<HTMLTextAreaElement>(root, "[data-field=paste]");
    ta.value = "ssh-ed25519 AAA a@x";
    fire(ta, "input");
    expect(text(root, "[data-field=summary]")).toBe("SSH will be on: 2 keys.");
    expect(get<HTMLElement>(root, "[data-field=preview]").hidden).toBe(false);
    expect(root.querySelectorAll("[data-field=preview] li")).toHaveLength(2);
  });

  it("one control's change keeps another's (no stale value)", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys, value: empty, onChange });
    const gh = get<HTMLInputElement>(root, "[data-field=github]");
    gh.value = "octocat";
    fire(gh, "input");
    const cb = get<HTMLInputElement>(root, "[data-hostkey='id_ed25519.pub']");
    cb.checked = true;
    fire(cb, "change");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ githubUser: "octocat", hostKeyIds: ["id_ed25519.pub"] }),
    );
  });

  it("counts a GitHub account whose keys haven't been checked yet as turning SSH on", () => {
    const root = SshAccessEditor({
      hostKeys: [],
      value: { ...empty, githubUser: "octocat" },
      onChange: vi.fn(),
    });
    expect(text(root, "[data-field=summary]")).toBe(
      "SSH will be on: the keys on github.com/octocat.",
    );
    expect(text(root, "[data-field=preview] li")).toBe("Every key on github.com/octocat");
  });

  it("shows the GitHub key count with a tick icon and a link", () => {
    const root = SshAccessEditor({
      hostKeys: [],
      value: { ...empty, githubUser: "octocat" },
      githubKeyCount: 1,
      onChange: vi.fn(),
    });
    const note = get(root, "[data-field=github-count]");
    expect(note.textContent).toBe("1 key from github.com/octocat.keys");
    expect(note.querySelector("svg")).not.toBeNull();
    expect(get<HTMLAnchorElement>(note, "a").href).toBe("https://github.com/octocat.keys");
  });
});

describe("SshAccessEditor: failures are visible", () => {
  it("a failed GitHub check is an error on the field, with a way to retry", () => {
    const onGithubUser = vi.fn();
    const root = SshAccessEditor({
      hostKeys: [],
      value: { ...empty, githubUser: "octocat" },
      githubKeyCount: 0,
      githubError: true,
      onChange: vi.fn(),
      onGithubUser,
    });
    const input = get<HTMLInputElement>(root, "[data-field=github]");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(get(root, ".form-field-error").textContent).toContain(
      "Couldn't reach GitHub to check octocat's keys.",
    );
    // Unknown is not the same as none: no count, and SSH isn't reported as on.
    expect(root.querySelector("[data-field=github-count]")).toBeNull();
    expect(get(root, "[data-field=summary]").textContent).toContain("SSH is off");
    get<HTMLButtonElement>(root, "[data-action=github-retry]").click();
    expect(onGithubUser).toHaveBeenCalledWith("octocat");
  });

  it("a GitHub name that does not exist says so on the field", () => {
    const root = SshAccessEditor({
      hostKeys: [],
      value: { ...empty, githubUser: "octocta" },
      githubKeyCount: 0,
      githubNotFound: true,
      onChange: vi.fn(),
    });
    expect(get(root, "[data-field=github]").getAttribute("aria-invalid")).toBe("true");
    expect(get(root, ".form-field-error").textContent).toContain(
      "GitHub has no account named octocta. Check the spelling.",
    );
    expect(root.textContent).not.toContain("no public keys");
    // Trying again would get the same answer: the name is what to change.
    expect(root.querySelector("[data-action=github-retry]")).toBeNull();
    expect(get(root, "[data-field=summary]").textContent).toContain("SSH is off");
  });

  it("an account with no keys is a warning, not an error", () => {
    const root = SshAccessEditor({
      hostKeys: [],
      value: { ...empty, githubUser: "octocat" },
      githubKeyCount: 0,
      onChange: vi.fn(),
    });
    expect(get(root, "[data-field=github-count]").classList.contains("status-warning")).toBe(true);
    expect(get(root, "[data-field=github-count]").textContent).toContain(
      "octocat has no public keys on GitHub",
    );
    expect(get(root, "[data-field=github]").hasAttribute("aria-invalid")).toBe(false);
    expect(get(root, "[data-field=summary]").textContent).toContain("SSH is off");
  });

  it("flags pasted text that isn't a public key, and a private key by name", () => {
    const root = SshAccessEditor({ hostKeys: [], value: empty, onChange: vi.fn() });
    const ta = get<HTMLTextAreaElement>(root, "[data-field=paste]");
    const error = () => {
      const node = get<HTMLElement>(ta.closest(".form-field") as Element, ".form-field-error");
      return node.hidden ? "" : node.textContent;
    };
    ta.value = "ssh-ed25519 AAA a@x\nhello";
    fire(ta, "input");
    expect(error()).toContain("Line 2 doesn't look like a public key.");
    ta.value = "-----BEGIN OPENSSH PRIVATE KEY-----";
    fire(ta, "input");
    expect(error()).toContain("That is a private key.");
    ta.value = "ssh-ed25519 AAA a@x";
    fire(ta, "input");
    expect(error()).toBe("");
  });

  it("passes on only the lines that are public keys", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys: [], value: empty, onChange });
    const ta = get<HTMLTextAreaElement>(root, "[data-field=paste]");
    ta.value = "ssh-ed25519 AAA a@x\nhello\nssh-rsa BBB b@y";
    fire(ta, "input");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ pastedKeys: ["ssh-ed25519 AAA a@x", "ssh-rsa BBB b@y"] }),
    );
    expect(get(root, "[data-field=summary]").textContent).toBe("SSH will be on: 2 keys.");
  });

  it("passes on nothing while a private key is in the box", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys: [], value: empty, onChange });
    const ta = get<HTMLTextAreaElement>(root, "[data-field=paste]");
    ta.value =
      "ssh-ed25519 AAA a@x\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----";
    fire(ta, "input");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ pastedKeys: [] }));
    expect(get(root, "[data-field=summary]").textContent).toBe(
      "SSH is off. Add a key below to turn it on.",
    );
  });

  it("rejects a port outside 1 to 65535 inline and doesn't emit it", () => {
    const onChange = vi.fn();
    const root = SshAccessEditor({ hostKeys: [], value: empty, showPort: true, onChange });
    const port = get<HTMLInputElement>(root, "[data-field=port]");
    port.value = "70000";
    fire(port, "input");
    expect(port.getAttribute("aria-invalid")).toBe("true");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ port: undefined }));
    port.value = "2222";
    fire(port, "input");
    expect(port.hasAttribute("aria-invalid")).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ port: 2222 }));
  });

  it("offers to create a key only when none was found and the host supports it", () => {
    const withKeys = SshAccessEditor({
      hostKeys,
      value: empty,
      onChange: vi.fn(),
      onGenerateKey: async () => true,
    });
    expect(withKeys.querySelector("[data-action=generate]")).toBeNull();
    const unsupported = SshAccessEditor({ hostKeys: [], value: empty, onChange: vi.fn() });
    expect(unsupported.querySelector("[data-action=generate]")).toBeNull();
  });

  it("says so when a key couldn't be created", async () => {
    for (const generate of [
      async () => false,
      async () => {
        throw new Error("ssh-keygen missing");
      },
    ]) {
      const root = SshAccessEditor({
        hostKeys: [],
        value: empty,
        onChange: vi.fn(),
        onGenerateKey: generate,
      });
      const btn = get<HTMLButtonElement>(root, "[data-action=generate]");
      btn.click();
      expect(btn.disabled).toBe(true);
      await new Promise((r) => setTimeout(r, 0));
      expect(btn.disabled).toBe(false);
      expect(get(root, "[data-field=generate] .status-error").textContent).toContain(
        "Couldn't create a key on this computer.",
      );
    }
  });

  it("shows no error when the key was created", async () => {
    const root = SshAccessEditor({
      hostKeys: [],
      value: empty,
      onChange: vi.fn(),
      onGenerateKey: async () => true,
    });
    get<HTMLButtonElement>(root, "[data-action=generate]").click();
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector("[data-field=generate] .status-error")).toBeNull();
  });
});
