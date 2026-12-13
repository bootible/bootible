// The account space: who is signed in, a list of links to its sections, and the
// sections. It draws into the element it is given and reaches the account only
// through the port, so the same screen serves the web page and the app.
import { StatusMessage, statusLine } from "../../components/StatusMessage";
import { el } from "../../lib/dom";
import {
  AccountError,
  type AccountPort,
  failureText,
  type Overview,
  type ProviderReturn,
} from "./port";
import { providerReturnNote, SECTIONS, type SectionContext, type SectionNote } from "./sections";

export interface AccountSpaceOptions {
  /** Called when the sign-in has ended, or the person signed out. */
  onSignedOut(): void;
  /** The section the address names (the text after #), shown first. */
  startAt?: string;
  /** Called when the account has been deleted, after the screen has said so. */
  onDeleted?(): void;
  /** The person has just come back from a provider they asked to link. */
  cameBack?: ProviderReturn | null;
  /** The person has just confirmed a new email address. */
  emailChanged?: boolean;
  /**
   * The screen is one of the app's, not a web page: the app's header signs out,
   * and a link to a section must not change the address, which is the app's screen.
   */
  inApp?: boolean;
  /**
   * Open the account page in the system browser, for what the app can't do
   * itself. True when it opened.
   */
  openInBrowser?(): Promise<boolean>;
}

export interface AccountSpace {
  /** Read the account again and redraw. */
  reload(): Promise<void>;
}

export function mountAccountSpace(
  host: HTMLElement,
  port: AccountPort,
  options: AccountSpaceOptions,
): AccountSpace {
  host.classList.add("account-space");
  const inApp = options.inApp === true;

  const head = el("header", "account-head");
  const title = el("h1", "account-title", "Your account");
  const who = el("p", "account-who muted");
  const signOut = el("button", "btn-ghost", "Sign out");
  signOut.type = "button";
  const headLine = el("div", "account-head-status");
  const headStatus = statusLine(headLine);
  const titles = el("div", "account-head-text");
  titles.append(title, who);
  head.append(titles);
  if (!inApp) head.append(signOut);

  const nav = el("nav", "account-nav");
  nav.setAttribute("aria-label", "Account sections");
  const links = el("ul", "account-nav-list");
  for (const section of SECTIONS) {
    const item = el("li");
    const link = el("a", "account-nav-link", section.title);
    link.href = `#${section.id}`;
    if (inApp) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const target = document.getElementById(section.id);
        if (!target || !main.contains(target)) return;
        target.scrollIntoView?.();
        const heading = target.querySelector<HTMLElement>("h2");
        if (heading) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      });
    }
    item.append(link);
    links.append(item);
  }
  nav.append(links);

  const main = el("div", "account-sections");
  const layout = el("div", "account-layout");
  layout.append(nav, main);
  host.replaceChildren(head, headLine, layout);

  signOut.addEventListener("click", async () => {
    headStatus.clear();
    signOut.disabled = true;
    try {
      await port.signOut();
      options.onSignedOut();
    } catch (error) {
      signOut.disabled = false;
      headStatus.set({
        kind: "error",
        message: failureText(error, "Couldn't sign you out. Try again."),
      });
    }
  });

  let first = true;

  /** What to say about the trip that brought the person here, if anything. */
  function returnNote(overview: Overview): SectionNote | null {
    if (options.cameBack) return providerReturnNote(options.cameBack, overview);
    if (options.emailChanged && overview.email) {
      return { section: "email", message: `Email changed. Your email is now ${overview.email}.` };
    }
    return null;
  }

  function draw(overview: Overview, given?: SectionNote): void {
    const note = given ?? (first ? returnNote(overview) : null);
    who.textContent = overview.email ? `Signed in as ${overview.email}` : "";
    nav.hidden = false;
    // Redrawing after a change takes away whatever had focus in the sections,
    // often the button that made it. Focus then goes to the heading of the
    // section the change's note is about, so it is not left on nothing.
    const active = document.activeElement;
    const focusWasHere = !active || active === document.body || main.contains(active);
    main.replaceChildren(...SECTIONS.map((section) => section.build(overview, ctx)));
    if (note) {
      const line = main.querySelector<HTMLElement>(`#${note.section} .account-panel-status`);
      if (line) statusLine(line).set({ kind: note.kind ?? "success", message: note.message });
      const heading = main.querySelector<HTMLElement>(`#${note.section} h2`);
      if (given && focusWasHere && heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
    const startAt =
      first && (options.cameBack ? "providers" : options.emailChanged ? "email" : options.startAt);
    const target = startAt ? document.getElementById(startAt) : null;
    if (target && main.contains(target)) target.scrollIntoView?.();
    first = false;
  }

  async function reload(note?: SectionNote): Promise<void> {
    if (first) {
      nav.hidden = true;
      main.replaceChildren(StatusMessage({ kind: "loading", message: "Reading your account…" }));
    }
    try {
      draw(await port.overview(), note);
    } catch (error) {
      if (error instanceof AccountError && error.kind === "signed-out") {
        options.onSignedOut();
        return;
      }
      nav.hidden = true;
      main.replaceChildren(
        StatusMessage({
          kind: "error",
          message: failureText(error, "Couldn't read your account."),
          retryLabel: "Try again",
          onRetry: () => {
            first = true;
            void reload();
          },
        }),
      );
    }
  }

  /** The account is gone: nothing here can be used any more, so say so and stop. */
  function deleted(): void {
    const heading = el("h1", "account-title", "Account deleted");
    heading.tabIndex = -1;
    const gone = el("div", "account-gone");
    gone.append(
      heading,
      el(
        "p",
        "muted",
        inApp
          ? "Your bootible account and everything saved in it have been deleted."
          : "Your bootible account and everything saved in it have been deleted. You can close this page.",
      ),
    );
    host.replaceChildren(gone);
    heading.focus();
    options.onDeleted?.();
  }

  const ctx: SectionContext = {
    port,
    reload,
    signedOut: options.onSignedOut,
    deleted,
    inApp,
    openInBrowser: options.openInBrowser,
  };

  void reload();
  return { reload: () => reload() };
}
