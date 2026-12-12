// The account space as a screen of the app, opened from the header's account
// menu. The same screens as the web page (web.ts), reaching the account through
// the app's main process.
import "./account.css";
import { registerRoute } from "../../lib/router";
import { setAccountSkipped } from "../../lib/session";
import { canLeave, refreshAccount, renderAccount } from "../auth/account-menu";
import { mountAccountSpace } from "./AccountSpace";
import { appPort } from "./app-port";

/** The screen's name in the address. */
export const ACCOUNT_VIEW = "youraccount";

const bridge = window.bootible?.cloud;

registerRoute(ACCOUNT_VIEW, () => {
  const host = document.querySelector<HTMLElement>("#account-space");
  if (!host || !bridge) return;
  mountAccountSpace(host, appPort(bridge), {
    inApp: true,
    // The sign-in ended somewhere else: ask the service, then go where that leaves us.
    onSignedOut: () => {
      void refreshAccount().then((state) => {
        location.hash = state.signedIn ? "platform" : "welcome";
      });
    },
    // The main process has already dropped the sign-in. The screen stays to say so.
    onDeleted: () => {
      setAccountSkipped(false);
      renderAccount({ signedIn: false });
    },
  });
});

document.querySelector<HTMLButtonElement>("#account-manage")?.addEventListener("click", () => {
  void (async () => {
    if (!(await canLeave())) return;
    location.hash = ACCOUNT_VIEW;
  })();
});

// Two-factor can be turned on or off on the screen, and the menu says which.
let wasHere = false;
window.addEventListener("hashchange", () => {
  const here = location.hash === `#${ACCOUNT_VIEW}`;
  if (wasHere && !here) void refreshAccount();
  wasHere = here;
});
