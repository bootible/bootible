// The account space's sections. Each is a panel that takes what the overview
// gave it, the port to act through, and `reload`, which reads the account again
// and redraws every section.
import { confirmDialog } from "../../components/ConfirmDialog";
import { uid } from "../../components/Field";
import { type StatusLine, statusLine } from "../../components/StatusMessage";
import { el } from "../../lib/dom";
import { ask, showCodes } from "./dialogs";
import {
  AccountError,
  type AccountPort,
  failureText,
  type Overview,
  type PasskeyInfo,
  type ProviderInfo,
  type ProviderReturn,
  type SignIn,
  type SyncKeyProblem,
  type TwoFactorSetup,
} from "./port";
import { twoFactorKey, twoFactorPicture } from "./two-factor";

/** A line said in a section after the account is read again. Good news unless told. */
export interface SectionNote {
  section: SectionId;
  message: string;
  kind?: "success" | "info" | "warning" | "error";
}

export interface SectionContext {
  port: AccountPort;
  /** Read the account again and redraw; `note` is shown in the section named. */
  reload(note?: SectionNote): Promise<void>;
  /** The sign-in has ended: go back to signing in. */
  signedOut(): void;
  /** The screen is the app's: what needs a browser is pointed to, not offered. */
  inApp?: boolean;
  /** Open the account page in the system browser. True when it opened. */
  openInBrowser?(): Promise<boolean>;
  /** The account has been deleted. */
  deleted(): void;
}

export type SectionId =
  | "email"
  | "passkeys"
  | "password"
  | "two-factor"
  | "sync"
  | "providers"
  | "sign-ins"
  | "delete";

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
 * In the app: a button that opens the account page in the browser, for what
 * only a browser can do. Says in the section whether it opened.
 */
function inBrowser(ctx: SectionContext, label: string, status: StatusLine): HTMLButtonElement {
  const open = button("btn-ghost", label);
  open.addEventListener("click", async () => {
    status.clear();
    open.disabled = true;
    const opened = await (ctx.openInBrowser?.() ?? Promise.resolve(false)).catch(() => false);
    open.disabled = false;
    status.set(
      opened
        ? { kind: "info", message: "Your account page is open in your browser." }
        : { kind: "error", message: "Couldn't open your browser. Try again." },
    );
  });
  return open;
}

/** Whether a button is waiting on the change it started. */
const waiting = (trigger: HTMLButtonElement): boolean =>
  trigger.getAttribute("aria-disabled") === "true";

/** The change behind a button is over, or has reached a point where the button
 *  can be pressed again. */
function ready(trigger: HTMLButtonElement): void {
  trigger.removeAttribute("aria-disabled");
}

/**
 * Run a change behind a button: the button waits, a failure is said in the
 * section, and a sign-in that has ended goes back to signing in.
 *
 * The waiting button is `aria-disabled`, not `disabled`: it ignores presses but
 * can still hold keyboard focus. A dialog the change opens hands focus back to
 * the button when it closes, and a disabled button cannot take it, so focus
 * would drop to the page. The next dialog in the change (the code after the
 * password) then opens from nowhere, and NVDA says nothing when it takes focus.
 * When the change is over and focus is on nothing anyway (a section that was
 * drawn again), it goes back to the button.
 */
async function act(
  ctx: SectionContext,
  trigger: HTMLButtonElement,
  status: StatusLine,
  refused: string,
  change: () => Promise<void>,
): Promise<void> {
  if (waiting(trigger)) return;
  status.clear();
  trigger.setAttribute("aria-disabled", "true");
  try {
    await change();
  } catch (error) {
    if (error instanceof AccountError && error.kind === "signed-out") {
      ctx.signedOut();
      return;
    }
    ready(trigger);
    status.set({ kind: "error", message: failureText(error, refused) });
  }
  const lost = !document.activeElement || document.activeElement === document.body;
  if (lost && trigger.isConnected && !waiting(trigger)) trigger.focus();
}

const WRONG_PASSWORD = { problem: "That password isn't right.", field: "password" };
const PASSWORD_HELP = "At least 8 characters.";
const WEAK_PASSWORD = {
  problem: "Use a password of 8 to 128 characters.",
  field: "next",
};

export const emailSection: SectionDef = {
  id: "email",
  title: "Email",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    const state = el("p", "account-state", "Your email is ");
    state.append(el("strong", "", overview.email), ".");
    body.append(
      state,
      el(
        "p",
        "account-panel-intro muted",
        "It is where bootible sends sign-in links and password resets. A new address takes over once you open the link we send to it.",
      ),
    );
    const change = button("btn-ghost", "Change email");
    const refused = "Couldn't ask for that change. Try again.";
    change.addEventListener("click", () =>
      act(ctx, change, status, refused, async () => {
        const sent = await ask<{ to: string } | "stale">({
          title: "Change your email",
          body: overview.hasPassword
            ? "We'll send a link to the new address. Your email changes when you open it. Enter your password to ask."
            : "We'll send a link to the new address. Your email changes when you open it.",
          fields: [
            { key: "email", label: "New email address", kind: "email" },
            ...(overview.hasPassword
              ? [{ key: "password", label: "Your password", kind: "current-password" } as const]
              : []),
          ],
          submitLabel: "Send the link",
          refused,
          async submit(values) {
            const to = values.email ?? "";
            const result = await ctx.port.changeEmail(to, values.password ?? "");
            if (result === "wrong") return WRONG_PASSWORD;
            if (result === "invalid") {
              return { problem: "That doesn't look like an email address.", field: "email" };
            }
            if (result === "same") {
              return { problem: "That is already your email address.", field: "email" };
            }
            return { done: result === "stale" ? "stale" : { to } };
          },
        });
        ready(change);
        if (sent === "stale") {
          status.set({ kind: "warning", message: "Sign in again to change your email." });
        } else if (sent) {
          status.set({
            kind: "success",
            message: `Link sent to ${sent.to}. Your email changes when you open it. We've told ${overview.email} too.`,
          });
        }
      }),
    );
    const actions = el("div", "account-actions");
    actions.append(change);
    body.append(actions);
    return root;
  },
};

const PASSKEY_ABOUT =
  "A passkey signs you in to bootible with this device's fingerprint, face, PIN or screen lock, in place of your password.";

function passkeyRow(
  p: PasskeyInfo,
  hasPassword: boolean,
  ctx: SectionContext,
  status: StatusLine,
): HTMLElement {
  const name = p.name || "Passkey";
  const added = day(p.createdAt);
  const about = `${added ? `Added ${added}. ` : ""}${
    p.synced ? "Kept on your other devices too." : "On one device only."
  }`;
  const remove = button("btn-ghost", "Remove");
  remove.setAttribute("aria-label", `Remove ${name}${added ? `, added ${added}` : ""}`);
  const title = "Remove this passkey?";
  const body =
    "You won't be able to sign in to bootible with it. Your other ways of signing in still work.";
  const refused = "Couldn't remove that passkey. Try again.";
  const LAST = "This passkey is the only way in to your account. Set a password first.";
  const removed = () => ctx.reload({ section: "passkeys", message: "Passkey removed." });

  remove.addEventListener("click", () =>
    act(ctx, remove, status, refused, async () => {
      if (hasPassword) {
        // The password is the proof, so the question and the proof are one dialog.
        const done = await ask({
          title,
          body: `${body} Enter your password to remove it.`,
          fields: [{ key: "password", label: "Your password", kind: "current-password" }],
          submitLabel: "Remove passkey",
          cancelLabel: "Keep it",
          danger: true,
          refused,
          async submit(values) {
            const result = await ctx.port.removePasskey(p.id, values.password ?? "");
            if (result === "wrong") return WRONG_PASSWORD;
            return result === "last" ? { problem: LAST } : { done: true };
          },
        });
        ready(remove);
        if (done) await removed();
        return;
      }
      const yes = await confirmDialog({
        title,
        body,
        confirmLabel: "Remove passkey",
        cancelLabel: "Keep it",
        danger: true,
      });
      ready(remove);
      if (!yes) return;
      const result = await ctx.port.removePasskey(p.id, "");
      if (result === "removed") {
        await removed();
        return;
      }
      status.set({
        kind: "warning",
        message: result === "last" ? LAST : "Sign in again to remove a passkey.",
      });
    }),
  );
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
      list.append(
        ...overview.passkeys.map((p) => passkeyRow(p, overview.hasPassword, ctx, status)),
      );
      body.append(list);
    } else {
      body.append(el("p", "account-empty", "No passkeys yet."));
    }

    const actions = el("div", "account-actions");
    if (ctx.inApp) {
      actions.append(
        el("p", "muted", "Passkeys can't be added in the app yet."),
        inBrowser(ctx, "Add a passkey in your browser", status),
      );
    } else if (!ctx.port.canMakePasskeys()) {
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
          ready(add);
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

export const passwordSection: SectionDef = {
  id: "password",
  title: "Password",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    const actions = el("div", "account-actions");

    if (overview.hasPassword) {
      body.append(
        el(
          "p",
          "account-panel-intro muted",
          "Changing your password signs you out everywhere else. This device stays signed in.",
        ),
      );
      const change = button("btn-ghost", "Change password");
      const refused = "Couldn't change your password. Try again.";
      change.addEventListener("click", () =>
        act(ctx, change, status, refused, async () => {
          const done = await ask({
            title: "Change your password",
            fields: [
              { key: "password", label: "Your current password", kind: "current-password" },
              { key: "next", label: "New password", kind: "new-password", help: PASSWORD_HELP },
            ],
            submitLabel: "Change password",
            refused,
            async submit(values) {
              const result = await ctx.port.changePassword(
                values.password ?? "",
                values.next ?? "",
              );
              if (result === "wrong") {
                return { problem: "That isn't your current password.", field: "password" };
              }
              return result === "weak" ? WEAK_PASSWORD : { done: true };
            },
          });
          ready(change);
          if (done) {
            await ctx.reload({
              section: "password",
              message: "Password changed. You've been signed out everywhere else.",
            });
          }
        }),
      );
      actions.append(change);
    } else {
      body.append(
        el(
          "p",
          "account-panel-intro muted",
          "This account has no password. You sign in with a passkey, or with Google, GitHub, Discord or Twitch. A password gives you one more way in.",
        ),
      );
      const set = button("btn-ghost", "Set a password");
      const refused = "Couldn't set a password. Try again.";
      set.addEventListener("click", () =>
        act(ctx, set, status, refused, async () => {
          const done = await ask<"set" | "stale">({
            title: "Set a password",
            fields: [
              { key: "next", label: "New password", kind: "new-password", help: PASSWORD_HELP },
            ],
            submitLabel: "Set password",
            refused,
            async submit(values) {
              const result = await ctx.port.setPassword(values.next ?? "");
              return result === "weak" ? WEAK_PASSWORD : { done: result };
            },
          });
          ready(set);
          if (done === "set") {
            await ctx.reload({ section: "password", message: "Password set." });
          } else if (done === "stale") {
            status.set({ kind: "warning", message: "Sign in again to set a password." });
          }
        }),
      );
      actions.append(set);
    }
    body.append(actions);
    return root;
  },
};

const BACKUP_ABOUT =
  "Each code signs you in once if you lose your authenticator app. They are shown only once: save them somewhere safe.";

/** The second half of turning two-factor on: scan, then confirm a code. */
async function confirmTwoFactor(
  ctx: SectionContext,
  setup: TwoFactorSetup,
  password: string,
): Promise<boolean> {
  const picture = el("img", "account-twofa-picture");
  picture.alt = "A code for your authenticator app to scan";
  picture.src = await twoFactorPicture(setup.uri);
  const key = el("p", "account-twofa-key");
  key.append(
    el("span", "muted", "Can't scan it? Type this key into the app: "),
    el("code", "account-code", twoFactorKey(setup.uri)),
  );
  const on = await ask({
    title: "Scan the code",
    body: "Scan this with your authenticator app, then enter the code the app shows.",
    extra: [picture, key],
    fields: [{ key: "code", label: "6-digit code", kind: "code" }],
    submitLabel: "Turn on two-factor",
    refused: "Couldn't turn on two-factor. Try again.",
    async submit(values) {
      const result = await ctx.port.confirmTwoFactor(values.code ?? "");
      return result === "on"
        ? { done: true }
        : { problem: "That code didn't match. Try the next one your app shows.", field: "code" };
    },
    // Closed before a code was confirmed: take the half-made setup off the account.
    onCancel: async () => {
      await ctx.port.stopTwoFactor(password);
    },
  });
  return on === true;
}

export const twoFactorSection: SectionDef = {
  id: "two-factor",
  title: "Two-factor sign-in",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    const intro = (text: string) => el("p", "account-panel-intro muted", text);
    const actions = el("div", "account-actions");

    if (!overview.hasPassword) {
      body.append(
        intro(
          "Two-factor sign-in asks for a code from an authenticator app after your password. This account has no password, so there is nothing for it to guard. Set a password first.",
        ),
      );
      return root;
    }

    const state = el("p", "account-state", "Two-factor sign-in is ");
    state.append(el("strong", "", overview.twoFactor ? "on" : "off"), ".");
    body.append(
      state,
      intro(
        overview.twoFactor
          ? "Signing in with your password also asks for a code from your authenticator app."
          : "Turn it on and signing in with your password also asks for a code from an authenticator app on your phone.",
      ),
    );

    if (!overview.twoFactor) {
      const turnOn = button("btn-ghost", "Turn on two-factor");
      const refused = "Couldn't start two-factor setup. Try again.";
      turnOn.addEventListener("click", () =>
        act(ctx, turnOn, status, refused, async () => {
          let password = "";
          const setup = await ask<TwoFactorSetup>({
            title: "Turn on two-factor",
            body: "Enter your password to begin. You'll need an authenticator app on your phone.",
            fields: [{ key: "password", label: "Your password", kind: "current-password" }],
            submitLabel: "Continue",
            refused,
            async submit(values) {
              password = values.password ?? "";
              const result = await ctx.port.startTwoFactor(password);
              return result === "wrong" ? WRONG_PASSWORD : { done: result };
            },
          });
          ready(turnOn);
          if (!setup) return;
          const on = await confirmTwoFactor(ctx, setup, password);
          password = "";
          if (!on) return;
          await showCodes({
            title: "Save your backup codes",
            body: `Two-factor sign-in is on. ${BACKUP_ABOUT}`,
            codes: setup.backupCodes,
          });
          await ctx.reload({ section: "two-factor", message: "Two-factor sign-in is on." });
        }),
      );
      actions.append(turnOn);
      body.append(actions);
      return root;
    }

    const codes = button("btn-ghost", "Get new backup codes");
    const codesRefused = "Couldn't make new backup codes. Try again.";
    codes.addEventListener("click", () =>
      act(ctx, codes, status, codesRefused, async () => {
        const made = await ask<string[]>({
          title: "Get new backup codes",
          body: "Your old backup codes will stop working. Enter your password to make a new set.",
          fields: [{ key: "password", label: "Your password", kind: "current-password" }],
          submitLabel: "Make new codes",
          refused: codesRefused,
          async submit(values) {
            const result = await ctx.port.newBackupCodes(values.password ?? "");
            return result === "wrong" ? WRONG_PASSWORD : { done: result };
          },
        });
        ready(codes);
        if (!made) return;
        await showCodes({
          title: "Save your new backup codes",
          body: `Your old codes no longer work. ${BACKUP_ABOUT}`,
          codes: made,
        });
        status.set({ kind: "success", message: "New backup codes made." });
      }),
    );

    const turnOff = button("btn-ghost", "Turn off two-factor");
    const offRefused = "Couldn't turn off two-factor. Try again.";
    turnOff.addEventListener("click", () =>
      act(ctx, turnOff, status, offRefused, async () => {
        const off = await ask({
          title: "Turn off two-factor?",
          body: "Signing in will need only your password. Your backup codes will stop working.",
          fields: [{ key: "password", label: "Your password", kind: "current-password" }],
          submitLabel: "Turn off two-factor",
          cancelLabel: "Keep it on",
          danger: true,
          refused: offRefused,
          async submit(values) {
            const result = await ctx.port.stopTwoFactor(values.password ?? "");
            return result === "wrong" ? WRONG_PASSWORD : { done: true };
          },
        });
        ready(turnOff);
        if (off) await ctx.reload({ section: "two-factor", message: "Two-factor sign-in is off." });
      }),
    );
    actions.append(codes, turnOff);
    body.append(actions);
    return root;
  },
};

const SYNC_ABOUT =
  "Your sync passphrase locks the passwords you save to your account. It is not your account password. bootible never sees it, so it can't be reset for you: your recovery code is the only other way back to them.";
const WORKING_KEY = "Working out your key…";
const WEAK_PASSPHRASE = { problem: "Use a passphrase of at least 8 characters.", field: "next" };

/** What a key change that did not go through says in its dialog. */
function syncProblem(
  problem: Exclude<SyncKeyProblem, "none">,
  wrong: { problem: string; field: string },
): { problem: string; field?: string } {
  if (problem === "wrong") return wrong;
  if (problem === "moved") {
    return { problem: "Your sync passphrase was changed somewhere else just now. Try again." };
  }
  return {
    problem: "This device couldn't do the key work. Try on a computer, or in the bootible app.",
  };
}

export const syncSection: SectionDef = {
  id: "sync",
  title: "Sync passphrase",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    if (!overview.syncPassphrase) {
      body.append(
        el("p", "account-state", "No sync passphrase yet."),
        el(
          "p",
          "account-panel-intro muted",
          ctx.inApp
            ? "Set one from the account menu: choose Set a sync passphrase."
            : "You set one in the bootible app, the first time you save a password to your account.",
        ),
      );
      return root;
    }
    body.append(
      el("p", "account-state", "A sync passphrase is set."),
      el("p", "account-panel-intro muted", SYNC_ABOUT),
    );

    const WRONG_PASSPHRASE = { problem: "That passphrase isn't right.", field: "passphrase" };
    const next = {
      key: "next",
      label: "New sync passphrase",
      kind: "passphrase",
      help: "At least 8 characters.",
    } as const;
    /** The account has no sync passphrase after all: show it as it is. */
    const gone = () =>
      ctx.reload({
        section: "sync",
        kind: "warning",
        message: "This account has no sync passphrase any more.",
      });

    /** One way of setting a new passphrase: with the old one, or the recovery code. */
    const setsPassphrase = (
      label: string,
      dialog: { title: string; body: string; submitLabel: string },
      opener: { key: "passphrase" | "code"; label: string; kind: "passphrase" | "recovery-code" },
      wrong: { problem: string; field: string },
      changed: string,
    ): HTMLButtonElement => {
      const trigger = button("btn-ghost", label);
      const refused = "Couldn't change your sync passphrase. Nothing was changed.";
      trigger.addEventListener("click", () =>
        act(ctx, trigger, status, refused, async () => {
          const done = await ask<"changed" | "none">({
            ...dialog,
            fields: [opener, next],
            working: WORKING_KEY,
            refused,
            async submit(values) {
              const typed = values[opener.key] ?? "";
              const result = await ctx.port.changeSyncPassphrase(
                opener.key === "code" ? { recoveryCode: typed } : { passphrase: typed },
                values.next ?? "",
              );
              if (result === "weak") return WEAK_PASSPHRASE;
              if (result === "changed" || result === "none") return { done: result };
              return syncProblem(result, wrong);
            },
          });
          ready(trigger);
          if (done === "none") await gone();
          else if (done) status.set({ kind: "success", message: changed });
        }),
      );
      return trigger;
    };

    const change = setsPassphrase(
      "Change sync passphrase",
      {
        title: "Change your sync passphrase",
        body: "Your saved passwords stay as they are, and your recovery code stays the same.",
        submitLabel: "Change passphrase",
      },
      { key: "passphrase", label: "Your current sync passphrase", kind: "passphrase" },
      WRONG_PASSPHRASE,
      "Sync passphrase changed. Your recovery code is the same as before.",
    );
    const forgot = setsPassphrase(
      "Forgot it? Use your recovery code",
      {
        title: "Set a new sync passphrase",
        body: "Enter your recovery code, then choose a new passphrase. Your saved passwords stay as they are.",
        submitLabel: "Set passphrase",
      },
      { key: "code", label: "Recovery code", kind: "recovery-code" },
      { problem: "That recovery code isn't right.", field: "code" },
      "Sync passphrase changed.",
    );

    const recovery = button("btn-ghost", "Get a new recovery code");
    const refused = "Couldn't make a new recovery code. Nothing was changed.";
    recovery.addEventListener("click", () =>
      act(ctx, recovery, status, refused, async () => {
        const made = await ask<{ code: string } | "none">({
          title: "Get a new recovery code",
          body: "Your current recovery code will stop working. Enter your sync passphrase to make a new one.",
          fields: [{ key: "passphrase", label: "Your sync passphrase", kind: "passphrase" }],
          submitLabel: "Make a new code",
          working: WORKING_KEY,
          refused,
          async submit(values) {
            const result = await ctx.port.newRecoveryCode(values.passphrase ?? "");
            if (typeof result === "object" || result === "none") return { done: result };
            return syncProblem(result, WRONG_PASSPHRASE);
          },
        });
        ready(recovery);
        if (made === "none") {
          await gone();
          return;
        }
        if (!made) return;
        await showCodes({
          title: "Save your recovery code",
          body: "If you forget your sync passphrase, this code is the only way back to your saved passwords. It is shown only once: save it somewhere safe. Your old code no longer works.",
          codes: [made.code],
          copyLabel: "Copy code",
          savedLabel: "I've saved it",
        });
        status.set({ kind: "success", message: "New recovery code made." });
      }),
    );

    const actions = el("div", "account-actions");
    actions.append(change, forgot, recovery);
    body.append(actions);
    return root;
  },
};

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  discord: "Discord",
  twitch: "Twitch",
};
const providerName = (id: string): string => PROVIDER_NAMES[id] ?? id;

/** What to say in the section when the person comes back from a provider. */
export function providerReturnNote(back: ProviderReturn, overview: Overview): SectionNote {
  const name = providerName(back.provider);
  const section = "providers" as const;
  if (overview.providers.some((p) => p.id === back.provider && p.linked)) {
    return { section, message: `${name} linked.` };
  }
  if (back.error === "email_doesn't_match") {
    return {
      section,
      kind: "warning",
      message: `That ${name} account uses a different email address from your bootible account, so it wasn't linked.`,
    };
  }
  if (back.error === "account_already_linked_to_different_user") {
    return {
      section,
      kind: "warning",
      message: `That ${name} account is already linked to another bootible account.`,
    };
  }
  if (back.error && back.error !== "access_denied") {
    return { section, kind: "error", message: `Couldn't link ${name}. Try again.` };
  }
  return { section, kind: "info", message: `${name} wasn't linked.` };
}

function providerRow(
  p: ProviderInfo,
  hasPassword: boolean,
  ctx: SectionContext,
  status: StatusLine,
): HTMLElement {
  const name = providerName(p.id);
  const password = { key: "password", label: "Your password", kind: "current-password" } as const;

  if (!p.linked) {
    const link = button("btn-ghost", "Link");
    link.setAttribute("aria-label", `Link ${name}`);
    const refused = `Couldn't link ${name}. Try again.`;
    link.addEventListener("click", () =>
      act(ctx, link, status, refused, async () => {
        const result = hasPassword
          ? await ask<"leaving" | "stale">({
              title: `Link ${name}`,
              body: `You'll sign in to ${name}, then come back here. Enter your password to go on.`,
              fields: [password],
              submitLabel: `Continue to ${name}`,
              refused,
              async submit(values) {
                const answer = await ctx.port.linkProvider(p.id, values.password ?? "");
                return answer === "wrong" ? WRONG_PASSWORD : { done: answer };
              },
            })
          : await ctx.port.linkProvider(p.id, "");
        if (result === "leaving") {
          status.set({ kind: "loading", message: `Taking you to ${name}…` });
          return;
        }
        ready(link);
        if (result === "stale") {
          status.set({ kind: "warning", message: `Sign in again to link ${name}.` });
        }
      }),
    );
    return row(name, "Not linked.", link);
  }

  const unlink = button("btn-ghost", "Unlink");
  unlink.setAttribute("aria-label", `Unlink ${name}`);
  const title = `Unlink ${name}?`;
  const body = `You won't be able to sign in to bootible with ${name}. Your other ways of signing in still work.`;
  const refused = `Couldn't unlink ${name}. Try again.`;
  const LAST = `${name} is the only way in to your account. Set a password or add a passkey first.`;
  const unlinked = () => ctx.reload({ section: "providers", message: `${name} unlinked.` });

  unlink.addEventListener("click", () =>
    act(ctx, unlink, status, refused, async () => {
      if (hasPassword) {
        const done = await ask({
          title,
          body: `${body} Enter your password to unlink it.`,
          fields: [password],
          submitLabel: `Unlink ${name}`,
          cancelLabel: "Keep it",
          danger: true,
          refused,
          async submit(values) {
            const result = await ctx.port.unlinkProvider(p.id, values.password ?? "");
            if (result === "wrong") return WRONG_PASSWORD;
            return result === "last" ? { problem: LAST } : { done: true };
          },
        });
        ready(unlink);
        if (done) await unlinked();
        return;
      }
      const yes = await confirmDialog({
        title,
        body,
        confirmLabel: `Unlink ${name}`,
        cancelLabel: "Keep it",
        danger: true,
      });
      ready(unlink);
      if (!yes) return;
      const result = await ctx.port.unlinkProvider(p.id, "");
      if (result === "unlinked") {
        await unlinked();
        return;
      }
      status.set({
        kind: "warning",
        message: result === "last" ? LAST : `Sign in again to unlink ${name}.`,
      });
    }),
  );
  return row(name, "Linked. You can sign in to bootible with it.", unlink);
}

export const providersSection: SectionDef = {
  id: "providers",
  title: "Other ways to sign in",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    if (!overview.providers.length) {
      body.append(el("p", "account-empty", "No other ways to sign in are set up here."));
      return root;
    }
    body.append(
      el(
        "p",
        "account-panel-intro muted",
        `Sign in to bootible with an account you already have. It has to use the same email address as your bootible account, ${overview.email}.`,
      ),
    );
    // Linking goes to the provider's site and back to a web page, so the app
    // lists what is linked and says where the rest is done.
    const shown = ctx.inApp ? overview.providers.filter((p) => p.linked) : overview.providers;
    if (shown.length) {
      const list = el("ul", "account-list");
      list.append(...shown.map((p) => providerRow(p, overview.hasPassword, ctx, status)));
      body.append(list);
    } else {
      body.append(el("p", "account-empty", "None linked yet."));
    }
    if (ctx.inApp && shown.length < overview.providers.length) {
      const actions = el("div", "account-actions");
      actions.append(
        el("p", "muted", "Other ways to sign in are linked in your browser, not in the app."),
        inBrowser(ctx, "Link one in your browser", status),
      );
      body.append(actions);
    }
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
const WHAT_GOES = "your saved setups, your saved passwords, your passkeys and the account itself";

export const deleteSection: SectionDef = {
  id: "delete",
  title: "Delete account",
  build(overview, ctx) {
    const { root, body, status } = panel(this);
    body.append(
      el(
        "p",
        "account-panel-intro muted",
        `Deleting your account removes ${WHAT_GOES}. It can't be undone.`,
      ),
    );
    const remove = button("btn-ghost", "Delete account");
    const refused = "Couldn't delete your account. Try again.";
    const forGood = `Delete ${overview.email} for good?`;
    const keep = "Keep my account";

    remove.addEventListener("click", () =>
      act(ctx, remove, status, refused, async () => {
        // Asked twice: once naming what goes, once for the proof.
        const first = await confirmDialog({
          title: "Delete your bootible account?",
          body: `This removes ${WHAT_GOES}, and signs you out everywhere. It can't be undone.`,
          confirmLabel: "Continue",
          cancelLabel: keep,
          danger: true,
        });
        if (!first) {
          ready(remove);
          return;
        }
        if (overview.hasPassword) {
          const done = await ask({
            title: forGood,
            body: "There is no way to get it back. Enter your password to delete it.",
            fields: [{ key: "password", label: "Your password", kind: "current-password" }],
            submitLabel: "Delete my account",
            cancelLabel: keep,
            danger: true,
            refused,
            async submit(values) {
              const result = await ctx.port.deleteAccount(values.password ?? "");
              // An account with a password is never asked to sign in again.
              return result === "deleted" ? { done: true } : WRONG_PASSWORD;
            },
          });
          ready(remove);
          if (done) ctx.deleted();
          return;
        }
        const second = await confirmDialog({
          title: forGood,
          body: "There is no way to get it back.",
          confirmLabel: "Delete my account",
          cancelLabel: keep,
          danger: true,
        });
        ready(remove);
        if (!second) return;
        const result = await ctx.port.deleteAccount("");
        if (result === "deleted") {
          ctx.deleted();
          return;
        }
        status.set({ kind: "warning", message: "Sign in again to delete your account." });
      }),
    );
    const actions = el("div", "account-actions");
    actions.append(remove);
    body.append(actions);
    return root;
  },
};

export const SECTIONS: readonly SectionDef[] = [
  emailSection,
  passkeysSection,
  passwordSection,
  twoFactorSection,
  syncSection,
  providersSection,
  signInsSection,
  deleteSection,
];
