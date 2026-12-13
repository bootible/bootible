// The account space's way to the account from inside the app. The app's main
// process holds the sign-in and makes the calls (main/account.ts); this hands
// the web port those calls in place of the browser's, so both read the server's
// answers the same way.
import { httpPort, type PortWindow } from "./http-port";
import { AccountError, type AccountPort } from "./port";

/** The part of the app's bridge this uses (preload: window.bootible.cloud). */
export interface AccountBridge {
  accountCall(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }>;
  signOut(): Promise<unknown>;
  /** Open the account page in the system browser. */
  openAccountPage(): Promise<boolean>;
}

/** Something the app's screen does not offer, should it ever be asked for. */
const notHere = async (): Promise<never> => {
  throw new AccountError("refused");
};

export function appPort(bridge: AccountBridge): AccountPort {
  const win: PortWindow = {
    fetch: (async (path: string, init: RequestInit = {}) => {
      const sent = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const answer = await bridge.accountCall(init.method ?? "GET", path, sent);
      // 0 is the main process's word for "couldn't reach the service".
      if (!answer.status) throw new TypeError("unreachable");
      return {
        status: answer.status,
        ok: answer.status >= 200 && answer.status < 300,
        json: async () => answer.body,
      };
    }) as unknown as typeof fetch,
    // No passkey can be made in the app's window: it is not on bootible's own
    // address, which a passkey is tied to. So one is never offered.
    navigator: {},
    location: { pathname: "", search: "", hash: "", assign: () => {} },
    history: { replaceState: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  return {
    ...httpPort(win),
    // Linking leaves for the provider's site and comes back to a web page.
    linkProvider: notHere,
    // The sign-in is the app's, not a cookie's: the app ends it.
    async signOut() {
      await bridge.signOut();
    },
  };
}
