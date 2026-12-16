import { el } from "../lib/dom";
import { icon } from "../lib/icons";
import { Field, textInput } from "./Field";
import { StatusMessage } from "./StatusMessage";

export interface HostKey {
  id: string;
  label: string;
  type: string;
  publicKey: string;
  /** It came with a loaded setup and isn't one of this computer's keys. */
  elsewhere?: boolean;
}

export interface SshAccessValue {
  /** Ids of the ticked keys among `hostKeys`. */
  hostKeyIds: string[];
  /** GitHub username — keys fetched at build (ROG) or on-device (Deck). */
  githubUser?: string;
  /** Pasted public keys (one per line). */
  pastedKeys: string[];
  /** Optional SSH port (devices that expose it). */
  port?: number;
}

export interface SshAccessOptions {
  /** Keys to tick, this computer's and a loaded setup's; empty hides them (e.g. Deck). */
  hostKeys: readonly HostKey[];
  /** File names of keys an old setup didn't keep: asks the person to choose again. */
  keyNames?: readonly string[];
  /** They chose keys, or said to leave the old ones out. */
  onNamesChecked?(): void;
  value: SshAccessValue;
  /** Show the port field (e.g. the Deck). */
  showPort?: boolean;
  /** Live GitHub key count for the current username (null/undefined = not checked). */
  githubKeyCount?: number | null;
  /** The GitHub key check for the current username failed (no connection, GitHub
   *  down). Not the same as an account with no keys, and shown differently. */
  githubError?: boolean;
  /** GitHub has no account of that name: a mistyped name, said on the field. */
  githubNotFound?: boolean;
  onChange(next: SshAccessValue): void;
  /** Fired when the GitHub username changes, so the host can fetch a live count. */
  onGithubUser?(user: string): void;
  /** Offer "Create a key on this computer" when none was found. Resolves false
   *  when the key couldn't be created, and the editor says so. On success the
   *  host re-mounts the editor with the new key. */
  onGenerateKey?(): Promise<boolean>;
}

/** "1 key", "2 keys". */
export function keyCount(n: number): string {
  return `${n} ${n === 1 ? "key" : "keys"}`;
}

const KEY_TYPE = /^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-\S+|sk-\S+@openssh\.com)\s+\S+/;

const PRIVATE_KEY = /PRIVATE KEY/;

/** The pasted lines that are public keys. Only these reach a device: a line the
 *  editor has flagged, a private key above all, is never written into a setup. */
export function publicKeyLines(lines: readonly string[]): string[] {
  if (lines.some((l) => PRIVATE_KEY.test(l))) return [];
  return lines.filter((l) => KEY_TYPE.test(l));
}

/** Why the pasted text can't be used, or null when every line is a public key. */
export function pastedKeysError(lines: readonly string[]): string | null {
  if (lines.some((l) => PRIVATE_KEY.test(l))) {
    return "That is a private key. Paste the public key instead (the file ending in .pub).";
  }
  const bad = lines.findIndex((l) => !KEY_TYPE.test(l));
  if (bad < 0) return null;
  return `Line ${bad + 1} doesn't look like a public key. One starts with ssh-ed25519 or ssh-rsa.`;
}

/** A pasted key as a person recognises it: its type and comment, not the blob. */
function describePasted(line: string): string {
  const [type = "", blob = "", ...comment] = line.split(/\s+/);
  const name = comment.join(" ") || `…${blob.slice(-8)}`;
  return `${name} (${type})`;
}

/**
 * One SSH-access editor for every device (cohesion U3). Model: "keys enable SSH" —
 * SSH is on when any key is supplied. Sources: this computer's keys (shown only
 * where there are any), keys a loaded setup brought, a GitHub username, and pasted keys, ending in a
 * preview of the keys that will be authorised. The host wires how each source
 * resolves (ROG bakes GitHub keys at build; the Deck fetches them on-device).
 * Presentational + emits the full value on every change.
 */
export function SshAccessEditor(o: SshAccessOptions): HTMLElement {
  // The live value, so the preview and one control's change never work from a
  // stale copy of another's.
  let v: SshAccessValue = { ...o.value };
  const root = el("div", "ssh-access");

  const summary = el("p", "ssh-summary");
  summary.dataset.field = "summary";
  const preview = el("details", "ssh-preview span-all");
  preview.dataset.field = "preview";
  const previewSum = el("summary", "ssh-preview-sum");
  const previewList = el("ul", "ssh-preview-list");
  preview.append(previewSum, previewList);

  const githubKnown = (): number | null =>
    v.githubUser && !o.githubError && o.githubKeyCount != null ? o.githubKeyCount : null;

  const refresh = (): void => {
    const hostChosen = o.hostKeys.filter((k) => v.hostKeyIds.includes(k.id));
    const known = hostChosen.length + v.pastedKeys.length + (githubKnown() ?? 0);
    // A GitHub name whose keys haven't been counted still turns SSH on.
    const pending = Boolean(v.githubUser) && githubKnown() === null && !o.githubError;
    const on = known > 0 || pending;
    const total = pending
      ? `${known > 0 ? `${keyCount(known)}, plus ` : ""}the keys on github.com/${v.githubUser}`
      : keyCount(known);
    summary.textContent = on
      ? `SSH will be on: ${total}.`
      : "SSH is off. Add a key below to turn it on.";

    preview.hidden = !on;
    previewSum.textContent = pending
      ? `Authorised keys: ${total}`
      : `Authorised keys: ${keyCount(known)} will be able to sign in`;
    const rows: string[] = [
      ...hostChosen.map(
        (k) => `${k.label} (${k.type}), from ${k.elsewhere ? "another" : "this"} computer`,
      ),
      ...v.pastedKeys.map((k) => `${describePasted(k)}, pasted`),
    ];
    if (v.githubUser && !o.githubError) {
      const n = githubKnown();
      rows.push(
        n === null
          ? `Every key on github.com/${v.githubUser}`
          : `${keyCount(n)} from github.com/${v.githubUser}`,
      );
    }
    previewList.replaceChildren(...rows.map((text) => el("li", "ssh-preview-item", text)));
  };

  const emit = (patch: Partial<SshAccessValue>): void => {
    v = { ...v, ...patch };
    o.onChange(v);
    refresh();
  };

  root.append(summary);

  // An old setup kept the names of its keys and not the keys.
  let namesNote: HTMLElement | undefined;
  const namesChecked = (): void => {
    if (!namesNote) return;
    namesNote.remove();
    namesNote = undefined;
    o.onNamesChecked?.();
  };
  if (o.keyNames && o.keyNames.length > 0) {
    namesNote = StatusMessage({
      kind: "warning",
      message: `This setup was saved with only the names of its SSH keys (${o.keyNames.join(", ")}), and the same name can be a different key on another computer. Choose the keys again below.`,
      actionLabel: "Leave them out",
      onAction: () => {
        namesChecked();
        // The button has gone, so don't leave a keyboard or controller nowhere.
        root.querySelector<HTMLInputElement>("input")?.focus();
      },
    });
    namesNote.classList.add("span-all");
    namesNote.dataset.field = "key-names";
    root.append(namesNote);
  }

  /** A list of keys to tick. */
  const keyList = (field: string, title: string, keys: readonly HostKey[]): HTMLElement => {
    const sec = el("fieldset", "ssh-sec span-all");
    sec.dataset.field = field;
    sec.append(el("legend", "option-name", title));
    for (const k of keys) {
      const row = el("label", "app-row");
      const cb = el("input", "app-check");
      cb.type = "checkbox";
      cb.dataset.hostkey = k.id;
      cb.checked = v.hostKeyIds.includes(k.id);
      cb.addEventListener("change", () => {
        const set = new Set(v.hostKeyIds);
        if (cb.checked) set.add(k.id);
        else set.delete(k.id);
        emit({ hostKeyIds: [...set] });
        namesChecked();
      });
      const meta = el("span", "app-meta");
      meta.append(el("span", "app-name", k.label), el("span", "app-id", k.type));
      row.append(cb, meta);
      sec.append(row);
    }
    return sec;
  };

  // This computer's keys (only where there are any), or a button to make one.
  const here = o.hostKeys.filter((k) => !k.elsewhere);
  if (here.length > 0) {
    root.append(keyList("hostkeys", "From this computer", here));
  } else if (o.onGenerateKey) {
    const generate = o.onGenerateKey;
    const sec = el("div", "ssh-sec span-all");
    sec.dataset.field = "generate";
    const btn = el("button", "btn-ghost ssh-generate", "Create a key on this computer");
    btn.type = "button";
    btn.dataset.action = "generate";
    const result = el("div", "ssh-generate-status");
    btn.addEventListener("click", () => {
      void (async () => {
        btn.disabled = true;
        result.replaceChildren(StatusMessage({ kind: "loading", message: "Creating a key…" }));
        let ok = false;
        try {
          ok = await generate();
        } catch {
          ok = false;
        }
        btn.disabled = false;
        result.replaceChildren(
          ...(ok
            ? []
            : [
                StatusMessage({
                  kind: "error",
                  message:
                    "Couldn't create a key on this computer. Try again, or paste a public key below.",
                }),
              ]),
        );
      })();
    });
    sec.append(el("p", "option-desc", "No SSH key was found on this computer."), btn, result);
    root.append(sec);
  }

  // Keys a loaded setup brought with it.
  const elsewhere = o.hostKeys.filter((k) => k.elsewhere);
  if (elsewhere.length > 0) {
    root.append(keyList("otherkeys", "From another computer", elsewhere));
  }

  // GitHub username.
  const cleanUser = (text: string): string => text.trim().replace(/[^A-Za-z0-9-]/g, "");
  const ghInput = textInput();
  ghInput.dataset.field = "github";
  ghInput.placeholder = "octocat";
  ghInput.value = v.githubUser ?? "";
  const gh = Field({
    label: "GitHub username",
    control: ghInput,
    help: "Adds every public key on that GitHub account.",
    className: "ssh-sec span-all",
  });
  // Live username into the value on every keystroke…
  ghInput.addEventListener("input", () => {
    emit({ githubUser: cleanUser(ghInput.value) || undefined });
  });
  // …but only request a key-count fetch on blur/Enter (no per-keystroke API spam).
  ghInput.addEventListener("change", () => {
    o.onGithubUser?.(cleanUser(ghInput.value));
  });
  if (v.githubUser && o.githubError) {
    // Distinct from an account with no keys: we don't know what it has.
    gh.setError(
      `Couldn't reach GitHub to check ${v.githubUser}'s keys. Check your connection, then try again.`,
    );
    const retry = el("button", "btn-ghost ssh-gh-retry", "Try again");
    retry.type = "button";
    retry.dataset.action = "github-retry";
    retry.addEventListener("click", () => o.onGithubUser?.(v.githubUser ?? ""));
    gh.root.append(retry);
  } else if (v.githubUser && o.githubNotFound) {
    // Not "no public keys": there is no such account, so the name is what to fix.
    gh.setError(`GitHub has no account named ${v.githubUser}. Check the spelling.`);
  } else if (v.githubUser && o.githubKeyCount === 0) {
    const none = StatusMessage({
      kind: "warning",
      message: `${v.githubUser} has no public keys on GitHub, so this adds nothing.`,
    });
    none.classList.add("ssh-ghcount");
    none.dataset.field = "github-count";
    gh.root.append(none);
  } else if (v.githubUser && o.githubKeyCount != null) {
    const note = el("p", "ssh-ghcount");
    note.dataset.field = "github-count";
    const link = el("a", "ssh-ghlink", `github.com/${v.githubUser}.keys`);
    link.href = `https://github.com/${v.githubUser}.keys`;
    link.rel = "noopener";
    note.append(icon("check"), `${keyCount(o.githubKeyCount)} from `, link);
    gh.root.append(note);
  }
  root.append(gh.root);

  // Paste.
  const ta = el("textarea", "form-control");
  ta.dataset.field = "paste";
  ta.rows = 2;
  ta.spellcheck = false;
  ta.placeholder = "ssh-ed25519 AAAA… you@computer";
  ta.value = v.pastedKeys.join("\n");
  const paste = Field({
    label: "Paste public keys",
    control: ta,
    help: "One key per line.",
    className: "ssh-sec span-all",
  });
  paste.setError(pastedKeysError(v.pastedKeys));
  ta.addEventListener("input", () => {
    const lines = ta.value
      .split("\n")
      .map((k) => k.trim())
      .filter(Boolean);
    paste.setError(pastedKeysError(lines));
    emit({ pastedKeys: publicKeyLines(lines) });
    if (v.pastedKeys.length > 0) namesChecked();
  });
  root.append(paste.root);

  // Optional port.
  if (o.showPort) {
    const port = textInput();
    port.inputMode = "numeric";
    port.dataset.field = "port";
    port.placeholder = "22";
    port.value = v.port ? String(v.port) : "";
    const portField = Field({
      label: "SSH port",
      control: port,
      help: "Leave blank for the usual port, 22.",
      className: "ssh-sec span-all",
    });
    port.addEventListener("input", () => {
      const text = port.value.trim();
      const n = Number(text);
      const ok = /^\d+$/.test(text) && n >= 1 && n <= 65535;
      portField.setError(text === "" || ok ? null : "Enter a port number from 1 to 65535.");
      emit({ port: ok ? n : undefined });
    });
    root.append(portField.root);
  }

  root.append(preview);
  refresh();
  return root;
}
