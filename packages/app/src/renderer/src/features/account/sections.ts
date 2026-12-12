// The account space's sections. Each is a panel that takes what the overview
// gave it, the port to act through, and `reload`, which reads the account again
// and redraws every section.
import { confirmDialog } from "../../components/ConfirmDialog";
import { uid } from "../../components/Field";
import { type StatusLine, statusLine } from "../../components/StatusMessage";
import { el } from "../../lib/dom";
import {
  AccountError,
  type AccountPort,
  failureText,
  type Overview,
  type PasskeyInfo,
  type SignIn,
} from "./port";

export interface SectionContext {
  port: AccountPort;
  /** Read the account again and redraw; `note` is shown in the section named. */
  reload(note?: { section: SectionId; message: string }): Promise<void>;
  /** The sign-in has ended: go back to signing in. */
  signedOut(): void;
}

export type SectionId = "passkeys" | "sign-ins";

export interface SectionDef {
  id: SectionId;
  title: string;
  build(overview: Overview, ctx: SectionContext): HTMLElement;
}

/** "12 Dec 2026", in the person's own time zone. */
export function day(at: string | null): string {
  const date = at ? new Date(at) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A panel with its title set into the top border, and a line for what happened. */
function panel(def: Pick<SectionDef, "id" | "title">): {
  root: HTMLElement;
  body: HTMLElement;
  status: StatusLine;
} {
  const root = el("section", "account-panel");
  root.id = def.id;
  const title = el("h2", "account-panel-title", def.title);
  title.id = uid("account-section");
  root.setAttribute("aria-labelledby", title.id);
  const body = el("div", "account-panel-body");
  const line = el("div", "account-panel-status");
  root.append(title, body, line);
  return { root, body, status: statusLine(line) };
}

function button(className: string, label: string): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  return node;
}

/** One line of a list: what it is, a line about it, and at most one thing to do. */
function row(name: string, about: string, action?: HTMLElement, tag?: string): HTMLElement {
  const item = el("li", "account-row");
  const text = el("div", "account-row-text");
  const title = el("p", "account-row-name", name);
  if (tag) title.append(el("span", "row-tag", tag));
  text.append(title, el("p", "account-row-about muted", about));
  item.append(text);
  if (action) item.append(action);
  return item;
}

/**
 * Run a change behind a button: the button waits, a failure is said in the
 * section, and a sign-in that has ended goes back to signing in.
 */
async function act(
  ctx: SectionContext,
  trigger: HTMLButtonElement,
  status: StatusLine,
  refused: string,
  change: () => Promise<void>,
): Promise<void> {
  status.clear();
  trigger.disabled = true;
  try {
    await change();
  } catch (error) {
    if (error instanceof AccountError && error.kind === "signed-out") {
      ctx.signedOut();
      return;
    }
    trigger.disabled = false;
    status.set({ kind: "error", message: failureText(error, refused) });
  }
}

const PASSKEY_ABOUT =
  "A passkey signs you in to bootible with this device's fingerprint, face, PIN or screen lock, in place of your password.";

function passkeyRow(p: PasskeyInfo, ctx: SectionContext, status: StatusLine): HTMLElement {
  const name = p.name || "Passkey";
  const added = day(p.createdAt);
  const about = `${added ? `Added ${added}. ` : ""}${
    p.synced ? "Kept on your other devices too." : "On one device only."
  }`;
  const remove = button("btn-ghost", "Remove");
  remove.setAttribute("aria-label", `Remove ${name}${added ? `, added ${added}` : ""}`);
  remove.addEventListener("click", async () => {
    const yes = await confirmDialog({
      title: "Remove this passkey?",
      body: "You won't be able to sign in to bootible with it. Your other ways of signing in still work.",
      confirmLabel: "Remove passkey",
      cancelLabel: "Keep it",
      danger: true,
    });
    if (!yes) return;
    await act(ctx, remove, status, "Couldn't remove that passkey. Try again.", async () => {
      await ctx.port.removePasskey(p.id);
      await ctx.reload({ section: "passkeys", message: "Passkey removed." });
    });
  });
  return row(name, about, remove);
}

export const passkeysSection: SectionDef = {
  id: "passkeys",
  title: "Passkeys",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    body.append(el("p", "account-panel-intro muted", PASSKEY_ABOUT));

    if (overview.passkeys.length) {
      const list = el("ul", "account-list");
      list.append(...overview.passkeys.map((p) => passkeyRow(p, ctx, status)));
      body.append(list);
    } else {
      body.append(el("p", "account-empty", "No passkeys yet."));
    }

    const actions = el("div", "account-actions");
    if (!ctx.port.canMakePasskeys()) {
      actions.append(
        el(
          "p",
          "muted",
          "This browser can't make passkeys. Try another browser, or open this page on your phone.",
        ),
      );
    } else if (!overview.canAddPasskey) {
      const again = button("btn-ghost", "Sign in again");
      again.addEventListener("click", () =>
        act(ctx, again, status, "Couldn't sign you out. Try again.", async () => {
          await ctx.port.signOut();
          ctx.signedOut();
        }),
      );
      actions.append(el("p", "muted", "To add a passkey, sign in again first."), again);
    } else {
      const add = button("btn-primary", "Add a passkey");
      add.addEventListener("click", () =>
        act(ctx, add, status, "No passkey was added.", async () => {
          const result = await ctx.port.addPasskey();
          if (result === "added") {
            await ctx.reload({ section: "passkeys", message: "Passkey added." });
            return;
          }
          add.disabled = false;
          status.set(
            result === "have"
              ? { kind: "info", message: "This device already has a passkey for bootible." }
              : result === "stale"
                ? { kind: "warning", message: "Sign in again to add a passkey." }
                : { kind: "info", message: "No passkey was added." },
          );
        }),
      );
      actions.append(add);
    }
    body.append(actions);
    return root;
  },
};

function signInRow(s: SignIn, ctx: SectionContext, status: StatusLine): HTMLElement {
  const about = `Signed in ${day(s.startedAt)}. Last used ${day(s.lastUsedAt)}.`;
  if (s.current) return row(s.device, about, undefined, "This device");
  const end = button("btn-ghost", "Sign out");
  end.setAttribute("aria-label", `Sign out ${s.device}, signed in ${day(s.startedAt)}`);
  end.addEventListener("click", async () => {
    const yes = await confirmDialog({
      title: `Sign out ${s.device}?`,
      body: "It will need to sign in again before it can use your account.",
      confirmLabel: "Sign out",
      cancelLabel: "Keep it signed in",
    });
    if (!yes) return;
    await act(ctx, end, status, "Couldn't sign that device out. Try again.", async () => {
      await ctx.port.endSignIn(s.id);
      await ctx.reload({ section: "sign-ins", message: `Signed out ${s.device}.` });
    });
  });
  return row(s.device, about, end);
}

export const signInsSection: SectionDef = {
  id: "sign-ins",
  title: "Where you're signed in",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    body.append(
      el(
        "p",
        "account-panel-intro muted",
        "Every browser and app signed in to your account. Sign out any you don't know or no longer use.",
      ),
    );
    const list = el("ul", "account-list");
    list.append(...overview.signIns.map((s) => signInRow(s, ctx, status)));
    body.append(list);

    const others = overview.signIns.filter((s) => !s.current).length;
    if (others > 1) {
      const all = button("btn-ghost", "Sign out everywhere else");
      all.addEventListener("click", async () => {
        const yes = await confirmDialog({
          title: "Sign out everywhere else?",
          body: `${others} other sign-ins will end. This one stays.`,
          confirmLabel: "Sign out everywhere else",
          cancelLabel: "Cancel",
        });
        if (!yes) return;
        await act(ctx, all, status, "Couldn't sign the others out. Try again.", async () => {
          await ctx.port.endOtherSignIns();
          await ctx.reload({ section: "sign-ins", message: "Signed out everywhere else." });
        });
      });
      const actions = el("div", "account-actions");
      actions.append(all);
      body.append(actions);
    }
    return root;
  },
};

/** The sections, in the order the page and its list of links show them. */
export const SECTIONS: readonly SectionDef[] = [passkeysSection, signInsSection];
