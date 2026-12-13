// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountAccountSpace } from "./AccountSpace";
import {
  AccountError,
  type AccountPort,
  type AddPasskeyResult,
  type ChangeEmailResult,
  type Overview,
  type RemovePasskeyResult,
  type SyncKeyBy,
  type SyncKeyProblem,
  type TwoFactorSetup,
  type UnlinkProviderResult,
} from "./port";
import { day } from "./sections";

// The picture needs a canvas, which jsdom has not got.
vi.mock("./two-factor", async (original) => ({
  ...(await original<typeof import("./two-factor")>()),
  twoFactorPicture: async () => "data:image/png;base64,AA==",
}));

// jsdom has the dialog element but not its modal methods (see ConfirmDialog.test.ts).
const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
let hadShowModal: unknown;
let hadClose: unknown;
beforeEach(() => {
  hadShowModal = proto.showModal;
  hadClose = proto.close;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  proto.showModal = hadShowModal;
  proto.close = hadClose;
  document.body.replaceChildren();
});

const OVERVIEW: Overview = {
  email: "u@example.com",
  hasPassword: false,
  twoFactor: false,
  syncPassphrase: false,
  canAddPasskey: true,
  passkeys: [{ id: "pk-1", name: null, synced: true, createdAt: "2026-12-12T12:00:00.000Z" }],
  providers: [],
  signIns: [
    {
      id: "s-here",
      device: "Chrome on Windows",
      startedAt: "2026-12-13T12:00:00.000Z",
      lastUsedAt: "2026-12-13T12:00:00.000Z",
      current: true,
    },
    {
      id: "s-phone",
      device: "Safari on iPhone",
      startedAt: "2026-12-01T12:00:00.000Z",
      lastUsedAt: "2026-12-10T12:00:00.000Z",
      current: false,
    },
    {
      id: "s-app",
      device: "The bootible app",
      startedAt: "2026-11-20T12:00:00.000Z",
      lastUsedAt: "2026-12-09T12:00:00.000Z",
      current: false,
    },
  ],
};

interface Fake {
  port: AccountPort;
  calls: string[];
  /** What the next overview() gives; an AccountError is thrown. */
  next: (Overview | AccountError)[];
  add: AddPasskeyResult | AccountError;
  fail: AccountError | null;
  canMake: boolean;
  /** What each change answers when it does not fail. */
  answers: {
    removePasskey: RemovePasskeyResult;
    changePassword: "changed" | "wrong" | "weak";
    changeEmail: ChangeEmailResult;
    setPassword: "set" | "weak" | "stale";
    startTwoFactor: TwoFactorSetup | "wrong";
    confirmTwoFactor: "on" | "wrong";
    stopTwoFactor: "off" | "wrong";
    newBackupCodes: string[] | "wrong";
    linkProvider: "leaving" | "wrong" | "stale";
    unlinkProvider: UnlinkProviderResult;
    deleteAccount: "deleted" | "wrong" | "stale";
  };
  /** What the sync key's changes answer, and what each was given. */
  sync: {
    changeSyncPassphrase: "changed" | "weak" | SyncKeyProblem;
    newRecoveryCode: { code: string } | SyncKeyProblem;
  };
  syncCalls: unknown[][];
}

function fake(first: Overview | AccountError = OVERVIEW): Fake {
  const f: Fake = {
    calls: [],
    next: [first],
    add: "added",
    fail: null,
    canMake: true,
    answers: {
      removePasskey: "removed",
      changePassword: "changed",
      changeEmail: "sent",
      setPassword: "set",
      startTwoFactor: "wrong",
      confirmTwoFactor: "on",
      stopTwoFactor: "off",
      newBackupCodes: [],
      linkProvider: "leaving",
      unlinkProvider: "unlinked",
      deleteAccount: "deleted",
    },
    sync: { changeSyncPassphrase: "changed", newRecoveryCode: { code: "" } },
    syncCalls: [],
    port: {} as AccountPort,
  };
  /** A change that answers: its name and what it was given, then its answer. */
  const answering =
    <K extends keyof Fake["answers"]>(name: K) =>
    async (...given: string[]): Promise<Fake["answers"][K]> => {
      f.calls.push([name, ...given.filter(Boolean)].join(" "));
      if (f.fail) throw f.fail;
      return f.answers[name];
    };
  const change = (name: string) => async () => {
    f.calls.push(name);
    if (f.fail) throw f.fail;
  };
  f.port = {
    async overview() {
      f.calls.push("overview");
      const answer = f.next.length > 1 ? f.next.shift() : f.next[0];
      if (answer instanceof AccountError) throw answer;
      return answer as Overview;
    },
    canMakePasskeys: () => f.canMake,
    async addPasskey() {
      f.calls.push("addPasskey");
      if (f.add instanceof AccountError) throw f.add;
      return f.add;
    },
    removePasskey: answering("removePasskey"),
    changePassword: answering("changePassword"),
    changeEmail: answering("changeEmail"),
    setPassword: answering("setPassword"),
    startTwoFactor: answering("startTwoFactor"),
    confirmTwoFactor: answering("confirmTwoFactor"),
    stopTwoFactor: answering("stopTwoFactor"),
    newBackupCodes: answering("newBackupCodes"),
    linkProvider: answering("linkProvider"),
    unlinkProvider: answering("unlinkProvider"),
    deleteAccount: answering("deleteAccount"),
    async changeSyncPassphrase(by: SyncKeyBy, next: string) {
      f.syncCalls.push(["changeSyncPassphrase", by, next]);
      if (f.fail) throw f.fail;
      return f.sync.changeSyncPassphrase;
    },
    async newRecoveryCode(passphrase: string) {
      f.syncCalls.push(["newRecoveryCode", passphrase]);
      if (f.fail) throw f.fail;
      return f.sync.newRecoveryCode;
    },
    endSignIn: (id) => change(`endSignIn ${id}`)(),
    endOtherSignIns: change("endOtherSignIns"),
    signOut: change("signOut"),
  };
  return f;
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

async function mount(f: Fake, startAt?: string) {
  const host = document.createElement("main");
  document.body.append(host);
  const onSignedOut = vi.fn();
  mountAccountSpace(host, f.port, { onSignedOut, startAt });
  await settle();
  return { host, onSignedOut };
}

const text = (node: Element | null | undefined) => node?.textContent ?? "";
const inSection = (id: string, selector: string) =>
  document.querySelector<HTMLElement>(`#${id} ${selector}`);
const buttonNamed = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const answer = (action: "confirm" | "cancel") =>
  document.querySelector<HTMLButtonElement>(`dialog [data-action="${action}"]`)?.click();

describe("the account space", () => {
  it("says it is reading the account until the account arrives", async () => {
    const f = fake();
    const host = document.createElement("main");
    document.body.append(host);
    mountAccountSpace(host, f.port, { onSignedOut: () => {} });
    expect(text(host.querySelector(".status-loading"))).toContain("Reading your account");
    expect(host.querySelector<HTMLElement>(".account-nav")?.hidden).toBe(true);
    await settle();
    expect(host.querySelector(".status-loading")).toBeNull();
  });

  it("names the account and links to each section by its title", async () => {
    const { host } = await mount(fake());
    expect(text(host.querySelector("h1"))).toBe("Your account");
    expect(text(host.querySelector(".account-who"))).toBe("Signed in as u@example.com");
    const links = [...host.querySelectorAll<HTMLAnchorElement>(".account-nav a")];
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Email", "#email"],
      ["Passkeys", "#passkeys"],
      ["Password", "#password"],
      ["Two-factor sign-in", "#two-factor"],
      ["Sync passphrase", "#sync"],
      ["Other ways to sign in", "#providers"],
      ["Where you're signed in", "#sign-ins"],
      ["Delete account", "#delete"],
    ]);
    for (const link of links) {
      const section = host.querySelector(link.getAttribute("href") ?? "");
      const title = document.getElementById(section?.getAttribute("aria-labelledby") ?? "");
      expect(text(title)).toBe(link.textContent);
    }
  });

  it("has one primary button", async () => {
    const { host } = await mount(fake());
    expect(host.querySelectorAll(".btn-primary")).toHaveLength(1);
  });

  it("says what went wrong when the account can't be read, and reads again on Try again", async () => {
    const f = fake(new AccountError("offline"));
    const { host } = await mount(f);
    expect(text(host.querySelector('[role="alert"]'))).toContain("Couldn't reach bootible");
    expect(host.querySelector(".account-panel")).toBeNull();
    f.next = [OVERVIEW];
    buttonNamed(host, "Try again")?.click();
    await settle();
    expect(host.querySelectorAll(".account-panel")).toHaveLength(8);
  });

  it("goes back to signing in when the sign-in has ended", async () => {
    const { onSignedOut } = await mount(fake(new AccountError("signed-out")));
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("signs out from the head of the page", async () => {
    const f = fake();
    const { host, onSignedOut } = await mount(f);
    buttonNamed(host.querySelector(".account-head") as HTMLElement, "Sign out")?.click();
    await settle();
    expect(f.calls).toContain("signOut");
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("says so, and stays, when signing out fails", async () => {
    const f = fake();
    f.fail = new AccountError("offline");
    const { host, onSignedOut } = await mount(f);
    const out = buttonNamed(host.querySelector(".account-head") as HTMLElement, "Sign out");
    out?.click();
    await settle();
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(text(host.querySelector(".account-head-status"))).toContain("Couldn't reach bootible");
    expect(out?.disabled).toBe(false);
  });
});

describe("Passkeys", () => {
  it("lists each passkey with the day it was added and where it is kept", async () => {
    const f = fake({
      ...OVERVIEW,
      passkeys: [
        ...OVERVIEW.passkeys,
        { id: "pk-2", name: "Work laptop", synced: false, createdAt: null },
      ],
    });
    await mount(f);
    const rows = [...document.querySelectorAll("#passkeys .account-row")];
    expect(text(rows[0]?.querySelector(".account-row-name"))).toBe("Passkey");
    expect(text(rows[0]?.querySelector(".account-row-about"))).toBe(
      `Added ${day("2026-12-12T12:00:00.000Z")}. Kept on your other devices too.`,
    );
    expect(text(rows[1]?.querySelector(".account-row-name"))).toBe("Work laptop");
    expect(text(rows[1]?.querySelector(".account-row-about"))).toBe("On one device only.");
  });

  it("says there are none when there are none", async () => {
    await mount(fake({ ...OVERVIEW, passkeys: [] }));
    expect(text(inSection("passkeys", ".account-empty"))).toBe("No passkeys yet.");
    expect(inSection("passkeys", ".account-list")).toBeNull();
  });

  it("asks before removing one, and removes nothing for Keep it", async () => {
    const f = fake();
    await mount(f);
    buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove")?.click();
    await settle();
    expect(text(document.querySelector("dialog h2"))).toBe("Remove this passkey?");
    answer("cancel");
    await settle();
    expect(f.calls).toEqual(["overview"]);
  });

  it("removes it for Remove passkey, reads the account again and says so", async () => {
    const f = fake();
    f.next = [OVERVIEW, { ...OVERVIEW, passkeys: [] }];
    await mount(f);
    buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove")?.click();
    await settle();
    answer("confirm");
    await settle();
    expect(f.calls).toEqual(["overview", "removePasskey pk-1", "overview"]);
    expect(text(inSection("passkeys", ".account-empty"))).toBe("No passkeys yet.");
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe("Passkey removed.");
  });

  it("says it couldn't, and lets the person try again, when the server refuses", async () => {
    const f = fake();
    f.fail = new AccountError("refused");
    await mount(f);
    const remove = buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove");
    remove?.click();
    await settle();
    answer("confirm");
    await settle();
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe(
      "Couldn't remove that passkey. Try again.",
    );
    expect(remove?.disabled).toBe(false);
  });

  it("adds one, reads the account again and says so", async () => {
    const f = fake();
    await mount(f);
    buttonNamed(document, "Add a passkey")?.click();
    await settle();
    expect(f.calls).toEqual(["overview", "addPasskey", "overview"]);
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe("Passkey added.");
  });

  it.each([
    ["have", "This device already has a passkey for bootible."],
    ["stopped", "No passkey was added."],
    ["stale", "Sign in again to add a passkey."],
  ] as const)("says what happened when adding ends as %s", async (result, message) => {
    const f = fake();
    f.add = result;
    await mount(f);
    const add = buttonNamed(document, "Add a passkey");
    add?.click();
    await settle();
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe(message);
    expect(add?.disabled).toBe(false);
    expect(f.calls).toEqual(["overview", "addPasskey"]);
  });

  it("offers Sign in again, not Add a passkey, when the sign-in is too old", async () => {
    const f = fake({ ...OVERVIEW, canAddPasskey: false });
    const { onSignedOut } = await mount(f);
    expect(buttonNamed(document, "Add a passkey")).toBeUndefined();
    expect(text(inSection("passkeys", ".account-actions"))).toContain(
      "To add a passkey, sign in again first.",
    );
    buttonNamed(inSection("passkeys", ".account-actions") as HTMLElement, "Sign in again")?.click();
    await settle();
    expect(f.calls).toContain("signOut");
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("says the browser can't make passkeys where it can't, and offers no button", async () => {
    const f = fake();
    f.canMake = false;
    await mount(f);
    expect(text(inSection("passkeys", ".account-actions"))).toContain(
      "This browser can't make passkeys.",
    );
    expect(inSection("passkeys", ".account-actions button")).toBeNull();
  });
});

describe("Where you're signed in", () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>("#sign-ins .account-row")];

  it("marks this device in words and gives it no Sign out of its own", async () => {
    await mount(fake());
    const here = rows()[0];
    expect(text(here?.querySelector(".account-row-name"))).toBe("Chrome on WindowsThis device");
    expect(text(here?.querySelector(".row-tag"))).toBe("This device");
    expect(here?.querySelector("button")).toBeNull();
  });

  it("says when each one signed in and was last used", async () => {
    await mount(fake());
    expect(text(rows()[1]?.querySelector(".account-row-about"))).toBe(
      `Signed in ${day("2026-12-01T12:00:00.000Z")}. Last used ${day("2026-12-10T12:00:00.000Z")}.`,
    );
  });

  it("names the device on each Sign out, for someone who cannot see the row", async () => {
    await mount(fake());
    expect(rows()[1]?.querySelector("button")?.getAttribute("aria-label")).toBe(
      `Sign out Safari on iPhone, signed in ${day("2026-12-01T12:00:00.000Z")}`,
    );
  });

  it("asks before signing a device out, naming it, and does nothing for Keep it signed in", async () => {
    const f = fake();
    await mount(f);
    rows()[1]?.querySelector("button")?.click();
    await settle();
    expect(text(document.querySelector("dialog h2"))).toBe("Sign out Safari on iPhone?");
    answer("cancel");
    await settle();
    expect(f.calls).toEqual(["overview"]);
  });

  it("signs that device out, reads the account again and says so", async () => {
    const f = fake();
    await mount(f);
    rows()[1]?.querySelector("button")?.click();
    await settle();
    answer("confirm");
    await settle();
    expect(f.calls).toEqual(["overview", "endSignIn s-phone", "overview"]);
    expect(text(inSection("sign-ins", ".account-panel-status"))).toBe(
      "Signed out Safari on iPhone.",
    );
  });

  it("signs out everywhere else after asking, and says how many will end", async () => {
    const f = fake();
    await mount(f);
    buttonNamed(document, "Sign out everywhere else")?.click();
    await settle();
    expect(text(document.querySelector("dialog p"))).toBe(
      "2 other sign-ins will end. This one stays.",
    );
    answer("confirm");
    await settle();
    expect(f.calls).toEqual(["overview", "endOtherSignIns", "overview"]);
  });

  it("offers Sign out everywhere else only when there is more than one other", async () => {
    await mount(fake({ ...OVERVIEW, signIns: OVERVIEW.signIns.slice(0, 2) }));
    expect(buttonNamed(document, "Sign out everywhere else")).toBeUndefined();
  });

  it("goes back to signing in when a change finds the sign-in ended", async () => {
    const f = fake();
    f.fail = new AccountError("signed-out");
    const { onSignedOut } = await mount(f);
    rows()[1]?.querySelector("button")?.click();
    await settle();
    answer("confirm");
    await settle();
    expect(onSignedOut).toHaveBeenCalledOnce();
  });
});

/** The box in the open dialog with this label. */
const box = (label: string) => {
  const found = [...document.querySelectorAll<HTMLLabelElement>("dialog label")].find(
    (l) => l.textContent === label,
  );
  return document.getElementById(found?.htmlFor ?? "") as HTMLInputElement | null;
};
const type = (label: string, value: string) => {
  const input = box(label);
  if (input) input.value = value;
};
const submit = async () => {
  document
    .querySelector("dialog form")
    ?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  await settle();
};
const dialogSays = () => text(document.querySelector("dialog .account-dialog-status"));
const WITH_PASSWORD: Overview = { ...OVERVIEW, hasPassword: true };

describe("removing a passkey from an account with a password", () => {
  const open = async (f: Fake) => {
    await mount(f);
    buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove")?.click();
    await settle();
  };

  it("asks for the password in the same dialog as the question", async () => {
    const f = fake(WITH_PASSWORD);
    await open(f);
    expect(text(document.querySelector("dialog h2"))).toBe("Remove this passkey?");
    expect(box("Your password")?.type).toBe("password");
    expect(box("Your password")?.autocomplete).toBe("current-password");
    expect(buttonNamed(document.querySelector("dialog") as HTMLElement, "Keep it")).toBeTruthy();
  });

  it("removes it with the password, reads the account again and says so", async () => {
    const f = fake(WITH_PASSWORD);
    await open(f);
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "removePasskey pk-1 correct horse", "overview"]);
    expect(document.querySelector("dialog")).toBeNull();
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe("Passkey removed.");
  });

  it("stays open on a wrong password, says so, and marks the box", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.removePasskey = "wrong";
    await open(f);
    type("Your password", "not it");
    await submit();
    expect(dialogSays()).toBe("That password isn't right.");
    expect(box("Your password")?.getAttribute("aria-invalid")).toBe("true");
    expect(f.calls).toEqual(["overview", "removePasskey pk-1 not it"]);
  });

  it("asks for the password before sending anything", async () => {
    const f = fake(WITH_PASSWORD);
    await open(f);
    await submit();
    expect(dialogSays()).toBe("Enter your password.");
    expect(f.calls).toEqual(["overview"]);
  });

  it("removes nothing for Keep it", async () => {
    const f = fake(WITH_PASSWORD);
    await open(f);
    answer("cancel");
    await settle();
    expect(f.calls).toEqual(["overview"]);
    expect(
      buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove")?.disabled,
    ).toBe(false);
  });
});

describe("removing a passkey from an account with no password", () => {
  it.each([
    ["last", "This passkey is the only way in to your account. Set a password first."],
    ["stale", "Sign in again to remove a passkey."],
  ] as const)("says why when the server answers %s", async (result, message) => {
    const f = fake();
    f.answers.removePasskey = result;
    await mount(f);
    buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove")?.click();
    await settle();
    answer("confirm");
    await settle();
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe(message);
    expect(f.calls).toEqual(["overview", "removePasskey pk-1"]);
  });
});

describe("Password", () => {
  const press = async (label: string) => {
    buttonNamed(inSection("password", ".account-actions") as HTMLElement, label)?.click();
    await settle();
  };

  it("changes the password with the current one, and says the other sign-ins ended", async () => {
    const f = fake(WITH_PASSWORD);
    await mount(f);
    await press("Change password");
    expect(box("Your current password")?.autocomplete).toBe("current-password");
    expect(box("New password")?.autocomplete).toBe("new-password");
    type("Your current password", "correct horse");
    type("New password", "battery staple");
    await submit();
    expect(f.calls).toEqual([
      "overview",
      "changePassword correct horse battery staple",
      "overview",
    ]);
    expect(text(inSection("password", ".account-panel-status"))).toBe(
      "Password changed. You've been signed out everywhere else.",
    );
  });

  it.each([
    ["wrong", "That isn't your current password.", "Your current password"],
    ["weak", "Use a password of 8 to 128 characters.", "New password"],
  ] as const)("stays open when the answer is %s, and points at the box", async (result, message, label) => {
    const f = fake(WITH_PASSWORD);
    f.answers.changePassword = result;
    await mount(f);
    await press("Change password");
    type("Your current password", "a");
    type("New password", "b");
    await submit();
    expect(dialogSays()).toBe(message);
    expect(box(label)?.getAttribute("aria-invalid")).toBe("true");
    expect(f.calls).toEqual(["overview", "changePassword a b"]);
  });

  it("says a failure in the dialog, and lets the person try again", async () => {
    const f = fake(WITH_PASSWORD);
    await mount(f);
    await press("Change password");
    f.fail = new AccountError("offline");
    type("Your current password", "a");
    type("New password", "b");
    await submit();
    expect(dialogSays()).toBe("Couldn't reach bootible. Check your connection and try again.");
    expect(
      document.querySelector<HTMLButtonElement>('dialog [data-action="submit"]')?.disabled,
    ).toBe(false);
  });

  it("goes back to signing in when the sign-in ended part-way", async () => {
    const f = fake(WITH_PASSWORD);
    const { onSignedOut } = await mount(f);
    await press("Change password");
    f.fail = new AccountError("signed-out");
    type("Your current password", "a");
    type("New password", "b");
    await submit();
    expect(document.querySelector("dialog")).toBeNull();
    expect(onSignedOut).toHaveBeenCalled();
  });

  it("offers Set a password, not Change password, to an account with none", async () => {
    const f = fake();
    f.next = [OVERVIEW, WITH_PASSWORD];
    await mount(f);
    expect(
      buttonNamed(inSection("password", "") as HTMLElement, "Change password"),
    ).toBeUndefined();
    await press("Set a password");
    expect(box("Your current password")).toBeNull();
    type("New password", "battery staple");
    await submit();
    expect(f.calls).toEqual(["overview", "setPassword battery staple", "overview"]);
    expect(text(inSection("password", ".account-panel-status"))).toBe("Password set.");
    expect(buttonNamed(inSection("password", "") as HTMLElement, "Change password")).toBeTruthy();
  });

  it("asks an old sign-in to sign in again before setting one", async () => {
    const f = fake();
    f.answers.setPassword = "stale";
    await mount(f);
    await press("Set a password");
    type("New password", "battery staple");
    await submit();
    expect(text(inSection("password", ".account-panel-status"))).toBe(
      "Sign in again to set a password.",
    );
  });
});

describe("Two-factor sign-in", () => {
  const SETUP = {
    uri: "otpauth://totp/bootible:u@example.com?secret=ABCDEFGHIJKL&issuer=bootible",
    backupCodes: ["aaaa-1111", "bbbb-2222"],
  };
  const press = async (label: string) => {
    buttonNamed(inSection("two-factor", ".account-actions") as HTMLElement, label)?.click();
    await settle();
  };
  const codes = () => [...document.querySelectorAll("dialog .account-codes li")].map(text);

  it("says to set a password first on an account with none, and offers nothing", async () => {
    await mount(fake());
    expect(text(inSection("two-factor", ".account-panel-intro"))).toContain(
      "Set a password first.",
    );
    expect(inSection("two-factor", "button")).toBeNull();
  });

  it("says in words whether it is on", async () => {
    await mount(fake(WITH_PASSWORD));
    expect(text(inSection("two-factor", ".account-state"))).toBe("Two-factor sign-in is off.");
    document.body.replaceChildren();
    await mount(fake({ ...WITH_PASSWORD, twoFactor: true }));
    expect(text(inSection("two-factor", ".account-state"))).toBe("Two-factor sign-in is on.");
  });

  it("turns on: password, scan and confirm a code, then the backup codes once", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.startTwoFactor = SETUP;
    f.next = [WITH_PASSWORD, { ...WITH_PASSWORD, twoFactor: true }];
    await mount(f);
    await press("Turn on two-factor");
    type("Your password", "correct horse");
    await submit();

    expect(text(document.querySelector("dialog h2"))).toBe("Scan the code");
    expect(document.querySelector<HTMLImageElement>("dialog img")?.alt).toBe(
      "A code for your authenticator app to scan",
    );
    expect(text(document.querySelector("dialog .account-twofa-key code"))).toBe("ABCD EFGH IJKL");
    expect(box("6-digit code")?.autocomplete).toBe("one-time-code");
    type("6-digit code", " 123456 ");
    await submit();

    expect(text(document.querySelector("dialog h2"))).toBe("Save your backup codes");
    expect(codes()).toEqual(SETUP.backupCodes);
    // The account is not read again until the codes are said to be saved.
    expect(f.calls).toEqual([
      "overview",
      "startTwoFactor correct horse",
      "confirmTwoFactor 123456",
    ]);
    const pressEscape = new Event("cancel", { cancelable: true });
    document.querySelector("dialog")?.dispatchEvent(pressEscape);
    expect(pressEscape.defaultPrevented).toBe(true);

    document.querySelector<HTMLButtonElement>('dialog [data-action="saved"]')?.click();
    await settle();
    expect(f.calls.at(-1)).toBe("overview");
    expect(text(inSection("two-factor", ".account-panel-status"))).toBe(
      "Two-factor sign-in is on.",
    );
    expect(text(inSection("two-factor", ".account-state"))).toBe("Two-factor sign-in is on.");
  });

  it("stays on the password when it is wrong", async () => {
    const f = fake(WITH_PASSWORD);
    await mount(f);
    await press("Turn on two-factor");
    type("Your password", "not it");
    await submit();
    expect(dialogSays()).toBe("That password isn't right.");
    expect(text(document.querySelector("dialog h2"))).toBe("Turn on two-factor");
  });

  it("stays on the code when it does not match", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.startTwoFactor = SETUP;
    f.answers.confirmTwoFactor = "wrong";
    await mount(f);
    await press("Turn on two-factor");
    type("Your password", "correct horse");
    await submit();
    type("6-digit code", "000000");
    await submit();
    expect(dialogSays()).toBe("That code didn't match. Try the next one your app shows.");
    expect(text(document.querySelector("dialog h2"))).toBe("Scan the code");
  });

  it("takes the half-made setup off the account when the scan is closed", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.startTwoFactor = SETUP;
    await mount(f);
    await press("Turn on two-factor");
    type("Your password", "correct horse");
    await submit();
    answer("cancel");
    await settle();
    expect(f.calls).toEqual([
      "overview",
      "startTwoFactor correct horse",
      "stopTwoFactor correct horse",
    ]);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("makes new backup codes with the password, and shows them once", async () => {
    const f = fake({ ...WITH_PASSWORD, twoFactor: true });
    f.answers.newBackupCodes = ["cccc-3333"];
    await mount(f);
    await press("Get new backup codes");
    expect(text(document.querySelector("dialog .media-dialog-body"))).toContain(
      "Your old backup codes will stop working.",
    );
    type("Your password", "correct horse");
    await submit();
    expect(codes()).toEqual(["cccc-3333"]);
    document.querySelector<HTMLButtonElement>('dialog [data-action="saved"]')?.click();
    await settle();
    expect(text(inSection("two-factor", ".account-panel-status"))).toBe("New backup codes made.");
  });

  it("turns off with the password, after saying what stops working", async () => {
    const f = fake({ ...WITH_PASSWORD, twoFactor: true });
    f.next = [{ ...WITH_PASSWORD, twoFactor: true }, WITH_PASSWORD];
    await mount(f);
    await press("Turn off two-factor");
    expect(text(document.querySelector("dialog h2"))).toBe("Turn off two-factor?");
    expect(buttonNamed(document.querySelector("dialog") as HTMLElement, "Keep it on")).toBeTruthy();
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "stopTwoFactor correct horse", "overview"]);
    expect(text(inSection("two-factor", ".account-panel-status"))).toBe(
      "Two-factor sign-in is off.",
    );
  });
});

describe("Email", () => {
  const press = async () => {
    buttonNamed(inSection("email", ".account-actions") as HTMLElement, "Change email")?.click();
    await settle();
  };

  it("names the address the account has", async () => {
    await mount(fake());
    expect(text(inSection("email", ".account-state"))).toBe("Your email is u@example.com.");
  });

  it("asks for the new address and the password, and says where the link went", async () => {
    const f = fake(WITH_PASSWORD);
    await mount(f);
    await press();
    expect(box("New email address")?.type).toBe("email");
    expect(box("New email address")?.autocomplete).toBe("email");
    type("New email address", " new@example.com ");
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "changeEmail new@example.com correct horse"]);
    expect(text(inSection("email", ".account-panel-status"))).toBe(
      "Link sent to new@example.com. Your email changes when you open it. We've told u@example.com too.",
    );
    // Nothing has changed yet, so the address shown is still the old one.
    expect(text(inSection("email", ".account-state"))).toBe("Your email is u@example.com.");
  });

  it.each([
    ["wrong", "That password isn't right.", "Your password"],
    ["invalid", "That doesn't look like an email address.", "New email address"],
    ["same", "That is already your email address.", "New email address"],
  ] as const)("stays open when the answer is %s, and points at the box", async (result, message, label) => {
    const f = fake(WITH_PASSWORD);
    f.answers.changeEmail = result;
    await mount(f);
    await press();
    type("New email address", "new@example.com");
    type("Your password", "x");
    await submit();
    expect(dialogSays()).toBe(message);
    expect(box(label)?.getAttribute("aria-invalid")).toBe("true");
  });

  it("asks an account with no password for the address alone, and an old sign-in to sign in again", async () => {
    const f = fake();
    f.answers.changeEmail = "stale";
    await mount(f);
    await press();
    expect(box("Your password")).toBeNull();
    type("New email address", "new@example.com");
    await submit();
    expect(f.calls).toEqual(["overview", "changeEmail new@example.com"]);
    expect(text(inSection("email", ".account-panel-status"))).toBe(
      "Sign in again to change your email.",
    );
  });

  it("says the email changed when the person comes back from confirming it", async () => {
    const host = document.createElement("main");
    document.body.append(host);
    mountAccountSpace(host, fake({ ...OVERVIEW, email: "new@example.com" }).port, {
      onSignedOut: () => {},
      emailChanged: true,
    });
    await settle();
    const line = inSection("email", ".account-panel-status");
    expect(line?.getAttribute("role")).toBe("status");
    expect(text(line)).toBe("Email changed. Your email is now new@example.com.");
    expect(line?.querySelector(".status-success")).not.toBeNull();
    expect(text(inSection("email", ".account-state"))).toBe("Your email is new@example.com.");
  });

  it("says nothing about a change when the person did not come back from one", async () => {
    await mount(fake());
    expect(text(inSection("email", ".account-panel-status"))).toBe("");
  });
});

describe("Other ways to sign in", () => {
  const PROVIDERS = [
    { id: "google", linked: true },
    { id: "github", linked: false },
  ];
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>("#providers .account-row")].map((r) => [
      text(r.querySelector(".account-row-name")),
      text(r.querySelector(".account-row-about")),
      r.querySelector("button")?.getAttribute("aria-label"),
    ]);
  const press = async (label: string) => {
    document.querySelector<HTMLButtonElement>(`#providers button[aria-label="${label}"]`)?.click();
    await settle();
  };
  const says = () => text(inSection("providers", ".account-panel-status"));

  it("says in words which are linked, and names each button for its provider", async () => {
    await mount(fake({ ...OVERVIEW, providers: PROVIDERS }));
    expect(rows()).toEqual([
      ["Google", "Linked. You can sign in to bootible with it.", "Unlink Google"],
      ["GitHub", "Not linked.", "Link GitHub"],
    ]);
    expect(text(inSection("providers", ".account-panel-intro"))).toContain("u@example.com");
  });

  it("says so when the server offers none", async () => {
    await mount(fake());
    expect(text(inSection("providers", ".account-empty"))).toBe(
      "No other ways to sign in are set up here.",
    );
  });

  it("asks for the password, then goes to the provider", async () => {
    const f = fake({ ...WITH_PASSWORD, providers: PROVIDERS });
    await mount(f);
    await press("Link GitHub");
    expect(text(document.querySelector("dialog h2"))).toBe("Link GitHub");
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "linkProvider github correct horse"]);
    expect(says()).toBe("Taking you to GitHub…");
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("stays open on a wrong password", async () => {
    const f = fake({ ...WITH_PASSWORD, providers: PROVIDERS });
    f.answers.linkProvider = "wrong";
    await mount(f);
    await press("Link GitHub");
    type("Your password", "x");
    await submit();
    expect(dialogSays()).toBe("That password isn't right.");
  });

  it("goes straight to the provider with no password, and asks an old sign-in to sign in again", async () => {
    const f = fake({ ...OVERVIEW, providers: PROVIDERS });
    await mount(f);
    await press("Link GitHub");
    expect(document.querySelector("dialog")).toBeNull();
    expect(f.calls).toEqual(["overview", "linkProvider github"]);
    expect(says()).toBe("Taking you to GitHub…");

    const old = fake({ ...OVERVIEW, providers: PROVIDERS });
    old.answers.linkProvider = "stale";
    document.body.replaceChildren();
    await mount(old);
    await press("Link GitHub");
    expect(says()).toBe("Sign in again to link GitHub.");
  });

  it("unlinks with the password, and says so", async () => {
    const f = fake({ ...WITH_PASSWORD, providers: PROVIDERS });
    await mount(f);
    await press("Unlink Google");
    expect(text(document.querySelector("dialog h2"))).toBe("Unlink Google?");
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "unlinkProvider google correct horse", "overview"]);
    expect(says()).toBe("Google unlinked.");
  });

  it.each([
    ["wrong", "That password isn't right."],
    ["last", "Google is the only way in to your account. Set a password or add a passkey first."],
  ] as const)("keeps the dialog open when unlinking answers %s", async (result, message) => {
    const f = fake({ ...WITH_PASSWORD, providers: PROVIDERS });
    f.answers.unlinkProvider = result;
    await mount(f);
    await press("Unlink Google");
    type("Your password", "x");
    await submit();
    expect(dialogSays()).toBe(message);
  });

  it("asks once with no password, and says what to add when it is the only way in", async () => {
    const f = fake({ ...OVERVIEW, providers: PROVIDERS });
    f.answers.unlinkProvider = "last";
    await mount(f);
    await press("Unlink Google");
    expect(f.calls).toEqual(["overview"]);
    answer("confirm");
    await settle();
    expect(f.calls).toEqual(["overview", "unlinkProvider google"]);
    expect(says()).toBe(
      "Google is the only way in to your account. Set a password or add a passkey first.",
    );
  });

  it("does nothing when the person keeps it", async () => {
    const f = fake({ ...OVERVIEW, providers: PROVIDERS });
    await mount(f);
    await press("Unlink Google");
    answer("cancel");
    await settle();
    expect(f.calls).toEqual(["overview"]);
  });

  describe("coming back from the provider", () => {
    const back = async (overview: Overview, error: string | null) => {
      const host = document.createElement("main");
      document.body.append(host);
      mountAccountSpace(host, fake(overview).port, {
        onSignedOut: () => {},
        cameBack: { provider: "github", error },
      });
      await settle();
      return inSection("providers", ".account-panel-status .status-msg");
    };
    const linked = { ...OVERVIEW, providers: [{ id: "github", linked: true }] };
    const notLinked = { ...OVERVIEW, providers: [{ id: "github", linked: false }] };

    it("says it is linked only when the account says so", async () => {
      const line = await back(linked, null);
      expect(text(line)).toBe("GitHub linked.");
      expect(line?.classList.contains("status-success")).toBe(true);
    });

    it.each([
      [
        "email_doesn't_match",
        "That GitHub account uses a different email address from your bootible account, so it wasn't linked.",
        "status-warning",
      ],
      [
        "account_already_linked_to_different_user",
        "That GitHub account is already linked to another bootible account.",
        "status-warning",
      ],
      ["access_denied", "GitHub wasn't linked.", "status-info"],
      [null, "GitHub wasn't linked.", "status-info"],
      ["invalid_code", "Couldn't link GitHub. Try again.", "status-error"],
    ] as const)("explains %s", async (error, message, kind) => {
      const line = await back(notLinked, error);
      expect(text(line)).toBe(message);
      expect(line?.classList.contains(kind)).toBe(true);
    });
  });
});

describe("Delete account", () => {
  const press = async () => {
    buttonNamed(inSection("delete", ".account-actions") as HTMLElement, "Delete account")?.click();
    await settle();
  };
  const asked = () => text(document.querySelector("dialog h2"));
  const WHAT = "your saved setups, your saved passwords, your passkeys and the account itself";

  it("says what goes before anything is pressed", async () => {
    await mount(fake());
    expect(text(inSection("delete", ".account-panel-intro"))).toBe(
      `Deleting your account removes ${WHAT}. It can't be undone.`,
    );
  });

  it("asks twice, the second time for the password, then says the account is gone", async () => {
    const f = fake(WITH_PASSWORD);
    const { host, onSignedOut } = await mount(f);
    await press();
    expect(asked()).toBe("Delete your bootible account?");
    expect(text(document.querySelector("dialog"))).toContain(WHAT);
    expect(f.calls).toEqual(["overview"]);
    answer("confirm");
    await settle();

    expect(asked()).toBe("Delete u@example.com for good?");
    expect(f.calls).toEqual(["overview"]);
    type("Your password", "correct horse");
    await submit();
    expect(f.calls).toEqual(["overview", "deleteAccount correct horse"]);

    expect(text(host.querySelector("h1"))).toBe("Account deleted");
    expect(document.activeElement).toBe(host.querySelector("h1"));
    expect(host.querySelector(".account-panel")).toBeNull();
    expect(host.querySelector("button")).toBeNull();
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("deletes nothing when the person keeps the account at the first question", async () => {
    const f = fake(WITH_PASSWORD);
    const { host } = await mount(f);
    await press();
    answer("cancel");
    await settle();
    expect(document.querySelector("dialog")).toBeNull();
    expect(f.calls).toEqual(["overview"]);
    expect(host.querySelectorAll(".account-panel").length).toBeGreaterThan(0);
    expect(buttonNamed(host, "Delete account")?.disabled).toBe(false);
  });

  it("deletes nothing when the person keeps the account at the second question", async () => {
    const f = fake(WITH_PASSWORD);
    await mount(f);
    await press();
    answer("confirm");
    await settle();
    document.querySelector<HTMLButtonElement>('dialog [data-action="cancel"]')?.click();
    await settle();
    expect(f.calls).toEqual(["overview"]);
  });

  it("stays open on a wrong password", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.deleteAccount = "wrong";
    const { host } = await mount(f);
    await press();
    answer("confirm");
    await settle();
    type("Your password", "x");
    await submit();
    expect(dialogSays()).toBe("That password isn't right.");
    expect(text(host.querySelector("h1"))).toBe("Your account");
  });

  it("asks twice with no password too", async () => {
    const f = fake();
    const { host } = await mount(f);
    await press();
    answer("confirm");
    await settle();
    expect(asked()).toBe("Delete u@example.com for good?");
    expect(f.calls).toEqual(["overview"]);
    answer("confirm");
    await settle();
    expect(f.calls).toEqual(["overview", "deleteAccount"]);
    expect(text(host.querySelector("h1"))).toBe("Account deleted");
  });

  it("asks an old sign-in with no password to sign in again", async () => {
    const f = fake();
    f.answers.deleteAccount = "stale";
    const { host } = await mount(f);
    await press();
    answer("confirm");
    await settle();
    answer("confirm");
    await settle();
    expect(text(inSection("delete", ".account-panel-status"))).toBe(
      "Sign in again to delete your account.",
    );
    expect(text(host.querySelector("h1"))).toBe("Your account");
  });

  it("says so when the server can't be reached, and leaves the account on screen", async () => {
    const f = fake();
    await mount(f);
    f.fail = new AccountError("offline");
    await press();
    answer("confirm");
    await settle();
    answer("confirm");
    await settle();
    expect(text(inSection("delete", ".account-panel-status"))).toContain("Couldn't reach bootible");
  });
});

describe("Sync passphrase", () => {
  const WITH_SYNC: Overview = { ...OVERVIEW, syncPassphrase: true };
  const press = async (label: string) => {
    buttonNamed(inSection("sync", ".account-actions") as HTMLElement, label)?.click();
    await settle();
  };
  const status = () => text(inSection("sync", ".account-panel-status"));

  it("says where a passphrase is set when the account has none, and offers no change", async () => {
    await mount(fake());
    expect(text(inSection("sync", ".account-state"))).toBe("No sync passphrase yet.");
    expect(text(inSection("sync", ".account-panel-intro"))).toContain("in the bootible app");
    expect(inSection("sync", "button")).toBeNull();
  });

  it("says what it is, that it is not the account password, and that it can't be reset", async () => {
    await mount(fake(WITH_SYNC));
    expect(text(inSection("sync", ".account-state"))).toBe("A sync passphrase is set.");
    const about = text(inSection("sync", ".account-panel-intro"));
    expect(about).toContain("It is not your account password.");
    expect(about).toContain("can't be reset for you");
    expect(
      [...(inSection("sync", ".account-actions")?.querySelectorAll("button") ?? [])].map((b) => [
        b.textContent,
        b.className,
      ]),
    ).toEqual([
      ["Change sync passphrase", "btn-ghost"],
      ["Forgot it? Use your recovery code", "btn-ghost"],
      ["Get a new recovery code", "btn-ghost"],
    ]);
  });

  it("changes the passphrase with the current one", async () => {
    const f = fake(WITH_SYNC);
    await mount(f);
    await press("Change sync passphrase");
    expect(text(document.querySelector("dialog h2"))).toBe("Change your sync passphrase");
    // Hidden as typed, and not offered to a password manager as the account's password.
    expect(box("Your current sync passphrase")?.type).toBe("password");
    expect(box("Your current sync passphrase")?.autocomplete).toBe("off");
    expect(box("New sync passphrase")?.autocomplete).toBe("off");
    type("Your current sync passphrase", " old one ");
    type("New sync passphrase", "new one here");
    await submit();
    // Typed as it was: a passphrase's spaces are part of it.
    expect(f.syncCalls).toEqual([
      ["changeSyncPassphrase", { passphrase: " old one " }, "new one here"],
    ]);
    expect(document.querySelector("dialog")).toBeNull();
    expect(status()).toBe("Sync passphrase changed. Your recovery code is the same as before.");
    // Nothing on the page changed, so the account is not read again.
    expect(f.calls).toEqual(["overview"]);
  });

  it.each([
    ["wrong", "That passphrase isn't right.", "Your current sync passphrase"],
    ["weak", "Use a passphrase of at least 8 characters.", "New sync passphrase"],
    [
      "moved",
      "Your sync passphrase was changed somewhere else just now. Try again.",
      "Your current sync passphrase",
    ],
    [
      "cannot",
      "This device couldn't do the key work. Try on a computer, or in the bootible app.",
      "Your current sync passphrase",
    ],
  ] as const)("stays open on %s", async (result, message, goesTo) => {
    const f = fake(WITH_SYNC);
    f.sync.changeSyncPassphrase = result;
    await mount(f);
    await press("Change sync passphrase");
    type("Your current sync passphrase", "old one here");
    type("New sync passphrase", "new one here");
    await submit();
    expect(dialogSays()).toBe(message);
    expect(document.activeElement).toBe(box(goesTo));
    expect(status()).toBe("");
  });

  it("says the key is being worked out while it is", async () => {
    const f = fake(WITH_SYNC);
    let finish: (value: "changed") => void = () => {};
    f.port.changeSyncPassphrase = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await mount(f);
    await press("Change sync passphrase");
    type("Your current sync passphrase", "old one here");
    type("New sync passphrase", "new one here");
    await submit();
    expect(dialogSays()).toContain("Working out your key");
    expect(
      document.querySelector<HTMLButtonElement>('dialog [data-action="cancel"]')?.disabled,
    ).toBe(true);
    finish("changed");
    await settle();
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("sets a new passphrase with the recovery code when the old one is forgotten", async () => {
    const f = fake(WITH_SYNC);
    await mount(f);
    await press("Forgot it? Use your recovery code");
    expect(text(document.querySelector("dialog h2"))).toBe("Set a new sync passphrase");
    expect(box("Recovery code")?.type).toBe("text");
    type("Recovery code", " abcd-efgh ");
    type("New sync passphrase", "new one here");
    await submit();
    expect(f.syncCalls).toEqual([
      ["changeSyncPassphrase", { recoveryCode: "abcd-efgh" }, "new one here"],
    ]);
    expect(status()).toBe("Sync passphrase changed.");
  });

  it("stays on a wrong recovery code", async () => {
    const f = fake(WITH_SYNC);
    f.sync.changeSyncPassphrase = "wrong";
    await mount(f);
    await press("Forgot it? Use your recovery code");
    type("Recovery code", "abcd");
    type("New sync passphrase", "new one here");
    await submit();
    expect(dialogSays()).toBe("That recovery code isn't right.");
    expect(document.activeElement).toBe(box("Recovery code"));
  });

  it("shows a new recovery code once, and waits to be told it is saved", async () => {
    const f = fake(WITH_SYNC);
    f.sync.newRecoveryCode = { code: "AB12-CD34-EF56" };
    await mount(f);
    await press("Get a new recovery code");
    expect(text(document.querySelector("dialog .media-dialog-body"))).toContain(
      "Your current recovery code will stop working.",
    );
    type("Your sync passphrase", "old one here");
    await submit();
    expect(f.syncCalls).toEqual([["newRecoveryCode", "old one here"]]);

    expect(text(document.querySelector("dialog h2"))).toBe("Save your recovery code");
    expect([...document.querySelectorAll("dialog .account-code")].map(text)).toEqual([
      "AB12-CD34-EF56",
    ]);
    // Shown whole, on one line: not split into the backup codes' two columns.
    expect(document.querySelector("dialog .account-codes")?.className).toBe(
      "account-codes account-codes-single",
    );
    expect(buttonNamed(document.querySelector("dialog") as HTMLElement, "Copy code")).toBeDefined();
    const pressEscape = new Event("cancel", { cancelable: true });
    document.querySelector("dialog")?.dispatchEvent(pressEscape);
    expect(pressEscape.defaultPrevented).toBe(true);
    expect(status()).toBe("");

    buttonNamed(document.querySelector("dialog") as HTMLElement, "I've saved it")?.click();
    await settle();
    expect(document.querySelector("dialog")).toBeNull();
    expect(status()).toBe("New recovery code made.");
    expect(document.body.textContent).not.toContain("AB12-CD34-EF56");
  });

  it("makes no code on a wrong passphrase", async () => {
    const f = fake(WITH_SYNC);
    f.sync.newRecoveryCode = "wrong";
    await mount(f);
    await press("Get a new recovery code");
    type("Your sync passphrase", "nope");
    await submit();
    expect(dialogSays()).toBe("That passphrase isn't right.");
    expect(text(document.querySelector("dialog h2"))).toBe("Get a new recovery code");
  });

  it("closing a dialog changes nothing", async () => {
    const f = fake(WITH_SYNC);
    await mount(f);
    for (const label of [
      "Change sync passphrase",
      "Forgot it? Use your recovery code",
      "Get a new recovery code",
    ]) {
      await press(label);
      document.querySelector<HTMLButtonElement>('dialog [data-action="cancel"]')?.click();
      await settle();
      expect(document.querySelector("dialog")).toBeNull();
      expect(
        buttonNamed(inSection("sync", ".account-actions") as HTMLElement, label)?.disabled,
      ).toBe(false);
    }
    expect(f.syncCalls).toEqual([]);
    expect(status()).toBe("");
  });

  it("shows the account as it is when the passphrase has gone in the meantime", async () => {
    const f = fake(WITH_SYNC);
    f.sync.changeSyncPassphrase = "none";
    await mount(f);
    f.next = [OVERVIEW];
    await press("Change sync passphrase");
    type("Your current sync passphrase", "old one here");
    type("New sync passphrase", "new one here");
    await submit();
    expect(text(inSection("sync", ".account-state"))).toBe("No sync passphrase yet.");
    expect(status()).toBe("This account has no sync passphrase any more.");
  });

  it("says so in the dialog when the server can't be reached, and goes back to signing in when signed out", async () => {
    const f = fake(WITH_SYNC);
    const { onSignedOut } = await mount(f);
    f.fail = new AccountError("offline");
    await press("Change sync passphrase");
    type("Your current sync passphrase", "old one here");
    type("New sync passphrase", "new one here");
    await submit();
    expect(dialogSays()).toContain("Couldn't reach bootible");
    f.fail = new AccountError("signed-out");
    await submit();
    expect(onSignedOut).toHaveBeenCalled();
  });
});

describe("the account space as a screen of the app", () => {
  async function mountInApp(f: Fake, opened = true) {
    const host = document.createElement("main");
    document.body.append(host);
    const onSignedOut = vi.fn();
    const onDeleted = vi.fn();
    const openInBrowser = vi.fn(async () => opened);
    f.canMake = false;
    mountAccountSpace(host, f.port, { onSignedOut, onDeleted, inApp: true, openInBrowser });
    await settle();
    return { host, onSignedOut, onDeleted, openInBrowser };
  }

  it("leaves signing out to the app's header", async () => {
    const { host } = await mountInApp(fake({ ...OVERVIEW, syncPassphrase: true }));
    expect(
      buttonNamed(host.querySelector(".account-head") as HTMLElement, "Sign out"),
    ).toBeUndefined();
    expect(
      [...host.querySelectorAll<HTMLAnchorElement>(".account-nav a")].map((a) => a.textContent),
    ).toEqual([
      "Email",
      "Passkeys",
      "Password",
      "Two-factor sign-in",
      "Sync passphrase",
      "Other ways to sign in",
      "Where you're signed in",
      "Delete account",
    ]);
    expect(host.querySelectorAll(".account-panel")).toHaveLength(8);
  });

  it("changes the sync passphrase and makes a new recovery code, as the web page does", async () => {
    const f = fake({ ...OVERVIEW, syncPassphrase: true });
    f.sync.newRecoveryCode = { code: "AB12-CD34-EF56" };
    await mountInApp(f);
    expect(
      [...(inSection("sync", ".account-actions")?.querySelectorAll("button") ?? [])].map(
        (b) => b.textContent,
      ),
    ).toEqual([
      "Change sync passphrase",
      "Forgot it? Use your recovery code",
      "Get a new recovery code",
    ]);
    buttonNamed(
      inSection("sync", ".account-actions") as HTMLElement,
      "Get a new recovery code",
    )?.click();
    await settle();
    type("Your sync passphrase", "old one here");
    await submit();
    expect(f.syncCalls).toEqual([["newRecoveryCode", "old one here"]]);
    expect([...document.querySelectorAll("dialog .account-code")].map(text)).toEqual([
      "AB12-CD34-EF56",
    ]);
  });

  it("says where in the app a first sync passphrase is set", async () => {
    await mountInApp(fake());
    expect(text(inSection("sync", ".account-panel-intro"))).toBe(
      "Set one from the account menu: choose Set a sync passphrase.",
    );
  });

  it("goes to a section without changing the address, which is the app's screen", async () => {
    const { host } = await mountInApp(fake());
    const link = [...host.querySelectorAll<HTMLAnchorElement>(".account-nav a")].find(
      (a) => a.textContent === "Password",
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(host.querySelector("#password h2"));
  });

  it("leaves the address alone on the web, where a section is part of it", async () => {
    const { host } = await mount(fake());
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    host.querySelector<HTMLAnchorElement>(".account-nav a")?.addEventListener("click", (e) => {
      // jsdom would try to navigate; the screen itself must not have stopped it.
      expect(e.defaultPrevented).toBe(false);
      e.preventDefault();
    });
    host.querySelector<HTMLAnchorElement>(".account-nav a")?.dispatchEvent(click);
    expect.assertions(1);
  });

  it("lists passkeys, and adds one in the browser", async () => {
    const { host, openInBrowser } = await mountInApp(fake());
    expect(text(inSection("passkeys", ".account-actions p"))).toBe(
      "Passkeys can't be added in the app yet.",
    );
    expect(buttonNamed(host, "Add a passkey")).toBeUndefined();
    expect(
      buttonNamed(inSection("passkeys", ".account-list") as HTMLElement, "Remove"),
    ).toBeDefined();
    buttonNamed(
      inSection("passkeys", ".account-actions") as HTMLElement,
      "Add a passkey in your browser",
    )?.click();
    await settle();
    expect(openInBrowser).toHaveBeenCalledTimes(1);
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe(
      "Your account page is open in your browser.",
    );
  });

  it("says so when the browser could not be opened", async () => {
    await mountInApp(fake(), false);
    const open = buttonNamed(
      inSection("passkeys", ".account-actions") as HTMLElement,
      "Add a passkey in your browser",
    );
    open?.click();
    await settle();
    expect(text(inSection("passkeys", ".account-panel-status"))).toBe(
      "Couldn't open your browser. Try again.",
    );
    expect(open?.disabled).toBe(false);
  });

  it("lists the linked ways to sign in, and says where another is linked", async () => {
    const f = fake({
      ...OVERVIEW,
      providers: [
        { id: "google", linked: true },
        { id: "github", linked: false },
      ],
    });
    const { openInBrowser } = await mountInApp(f);
    const rows = [...(inSection("providers", ".account-list")?.querySelectorAll("li") ?? [])];
    expect(rows).toHaveLength(1);
    expect(text(rows[0])).toContain("Google");
    expect(
      buttonNamed(inSection("providers", ".account-panel-body") as HTMLElement, "Link"),
    ).toBeUndefined();
    expect(text(inSection("providers", ".account-actions p"))).toBe(
      "Other ways to sign in are linked in your browser, not in the app.",
    );
    buttonNamed(
      inSection("providers", ".account-actions") as HTMLElement,
      "Link one in your browser",
    )?.click();
    await settle();
    expect(openInBrowser).toHaveBeenCalledTimes(1);
  });

  it("says none are linked when none are, and nothing more when all are", async () => {
    await mountInApp(fake({ ...OVERVIEW, providers: [{ id: "github", linked: false }] }));
    expect(text(inSection("providers", ".account-empty"))).toBe("None linked yet.");
    document.body.replaceChildren();
    await mountInApp(fake({ ...OVERVIEW, providers: [{ id: "github", linked: true }] }));
    expect(inSection("providers", ".account-actions")).toBeNull();
  });

  it("says the account is deleted without talking about a page", async () => {
    const { host, onDeleted } = await mountInApp(fake());
    buttonNamed(inSection("delete", ".account-actions") as HTMLElement, "Delete account")?.click();
    await settle();
    answer("confirm");
    await settle();
    answer("confirm");
    await settle();
    expect(text(host.querySelector("h1"))).toBe("Account deleted");
    expect(text(host.querySelector(".account-gone p"))).toBe(
      "Your bootible account and everything saved in it have been deleted.",
    );
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
});

describe("where focus goes when a dialog closes", () => {
  const WITH_SYNC: Overview = { ...WITH_PASSWORD, syncPassphrase: true };
  /** Focus a section's button and press it, as a person does. */
  const pressIn = async (section: string, label: string) => {
    const button = buttonNamed(inSection(section, ".account-actions") as HTMLElement, label);
    button?.focus();
    button?.click();
    await settle();
    return button;
  };
  const inDialog = (label: string) =>
    buttonNamed(document.querySelector("dialog") as HTMLElement, label);

  it("goes back to the button that opened it when it is closed", async () => {
    await mount(fake(WITH_SYNC));
    const trigger = await pressIn("sync", "Change sync passphrase");
    expect(document.activeElement).toBe(box("Your current sync passphrase"));
    answer("cancel");
    await settle();
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("goes back to the button once a change shown in a second dialog is done", async () => {
    const f = fake(WITH_SYNC);
    f.sync.newRecoveryCode = { code: "AB12-CD34-EF56" };
    await mount(f);
    const trigger = await pressIn("sync", "Get a new recovery code");
    type("Your sync passphrase", "old one here");
    await submit();
    inDialog("I've saved it")?.click();
    await settle();
    expect(text(inSection("sync", ".account-panel-status"))).toBe("New recovery code made.");
    expect(document.activeElement).toBe(trigger);
  });

  it("goes back to the waiting button between two dialogs, so the second opens from it", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.startTwoFactor = {
      uri: "otpauth://totp/bootible:u@example.com?secret=ABCDEFGHIJKL&issuer=bootible",
      backupCodes: ["aaaa-1111"],
    };
    await mount(f);
    const trigger = await pressIn("two-factor", "Turn on two-factor");
    // Waiting, but still able to hold focus.
    expect(trigger?.disabled).toBe(false);
    expect(trigger?.getAttribute("aria-disabled")).toBe("true");
    trigger?.click();
    await settle();
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    const focused: EventTarget[] = [];
    const note = (event: FocusEvent) => {
      if (event.target) focused.push(event.target);
    };
    document.addEventListener("focusin", note);
    type("Your password", "correct horse");
    await submit();
    document.removeEventListener("focusin", note);
    expect(focused).toEqual([trigger, box("6-digit code")]);
  });

  it("goes to the section's heading when the change redraws the sections", async () => {
    const f = fake(WITH_PASSWORD);
    f.answers.startTwoFactor = {
      uri: "otpauth://totp/bootible:u@example.com?secret=ABCDEFGHIJKL&issuer=bootible",
      backupCodes: ["aaaa-1111"],
    };
    f.next = [WITH_PASSWORD, { ...WITH_PASSWORD, twoFactor: true }];
    await mount(f);
    await pressIn("two-factor", "Turn on two-factor");
    type("Your password", "correct horse");
    await submit();
    type("6-digit code", "123456");
    await submit();
    inDialog("I've saved them")?.click();
    await settle();
    expect(text(inSection("two-factor", ".account-state"))).toBe("Two-factor sign-in is on.");
    expect(document.activeElement).toBe(inSection("two-factor", "h2"));
  });
});
