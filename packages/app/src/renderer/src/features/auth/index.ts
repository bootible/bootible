// The cloud-account auth flow, split by step: welcome / sign-in (welcome.ts), the
// sync-key passphrase setup/unlock/recovery (synckey.ts), the two-factor code
// asked for at sign-in (twofa.ts) and the header's account menu (account-menu.ts),
// over shared primitives (shared.ts). Importing this barrel registers every
// step's DOM handlers and re-exports the entry points main needs: the cloud
// handle, the account-menu refresh, and the post-sign-in router.
export { refreshAccount } from "./account-menu";
export { cloud } from "./shared";
export { afterSignIn } from "./synckey";

import "./twofa";
