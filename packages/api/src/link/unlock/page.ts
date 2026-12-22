/**
 * The second step of the phone's approve page: "Send your saved passwords too?",
 * or for the bootible app on a handheld, "Send your saved files too?".
 * The page's own script calls `bootibleUnlock` once "Yes, allow" has gone
 * through; everything it shows is already in the page, hidden, with its copy in
 * data- attributes.
 *
 * The API package is typed without the DOM (it runs in a Worker), so this names
 * only the parts of the page it touches.
 */
import type { KeyMaterial } from "@bootible/core/cloud-crypto";
import {
  handheldKey,
  hasFiles,
  keyStore,
  type PhoneDeps,
  readKeyMaterial,
  type Sent,
  sendFiles,
  sendNone,
  sendPasswords,
} from "./passwords";

interface Node {
  hidden: boolean;
  textContent: string | null;
  dataset: Record<string, string | undefined>;
  addEventListener(type: string, handler: (event: { preventDefault(): void }) => void): void;
  querySelectorAll(selector: string): ArrayLike<{ disabled: boolean }>;
}
interface Field extends Node {
  value: string;
  focus(): void;
}
export interface PhonePage {
  getElementById(id: string): Node | null;
}
export interface PhoneWindow {
  location: { hash: string };
  sessionStorage: { getItem(key: string): string | null; removeItem(key: string): void };
  fetch: typeof fetch;
  setTimeout(run: () => void, ms: number): unknown;
  bootibleUnlock?: (finish: (text: string) => void, allowed: string) => void;
}

/** Lets the page draw "Opening your passwords…" before Argon2id holds the thread. */
const drawn = (win: PhoneWindow): Promise<void> =>
  new Promise((resolve) => win.setTimeout(resolve, 50));

export function installUnlock(win: PhoneWindow, page: PhonePage): void {
  win.bootibleUnlock = (finish, allowed) => {
    const root = page.getElementById("app");
    const form = page.getElementById("unlock");
    const field = page.getElementById("passphrase") as Field | null;
    const skip = page.getElementById("unlock-skip");
    const msg = page.getElementById("unlock-msg");
    const id = root?.dataset.id ?? "";
    let kept: string | null = null;
    try {
      kept = win.sessionStorage.getItem(keyStore(id));
      win.sessionStorage.removeItem(keyStore(id));
    } catch {}
    const key = handheldKey(win.location.hash, kept);
    const none = { id, fetch: win.fetch.bind(win) };
    if (!root || !form || !field || !skip || !msg || !key) {
      void sendNone(none);
      finish(allowed);
      return;
    }
    const deps: PhoneDeps = { ...none, key };
    const copy = form.dataset;
    const files = copy.send === "files";
    const busy = (on: boolean) => {
      for (const button of Array.from(form.querySelectorAll("button"))) button.disabled = on;
    };
    const end = (text: string | undefined) => {
      field.value = "";
      form.hidden = true;
      finish(text ?? allowed);
    };
    const ended: Record<Exclude<Sent, "wrong" | "offline">, string | undefined> = {
      sent: copy.sent,
      none: copy.none,
      cannot: copy.cannot,
      gone: copy.gone,
    };

    void readKeyMaterial(deps.fetch).then(async (material) => {
      // No sync key means no saved passwords and no kept files; a fault here is
      // not worth a dead end. Nor is the app asked about files it has none of.
      if (!material || material === "offline" || (files && !(await hasFiles(deps.fetch)))) {
        void sendNone(deps);
        finish(allowed);
        return;
      }
      const question = page.getElementById("question");
      if (question) question.hidden = true;
      form.hidden = false;
      field.focus();
      wire(material);
    });

    function wire(material: KeyMaterial): void {
      skip?.addEventListener("click", () => {
        void sendNone(deps);
        end(allowed);
      });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        const passphrase = field?.value ?? "";
        if (!passphrase || !msg || !field) return;
        busy(true);
        msg.textContent = copy.working ?? "";
        void drawn(win)
          .then(() => (files ? sendFiles : sendPasswords)(deps, material, passphrase))
          .then((how) => {
            if (how === "wrong" || how === "offline") {
              busy(false);
              msg.textContent = (how === "wrong" ? copy.wrong : root?.dataset.offline) ?? "";
              if (how === "wrong") field.value = "";
              field.focus();
              return;
            }
            end(ended[how]);
          });
      });
    }
  };
}
