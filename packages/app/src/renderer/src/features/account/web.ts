// The account space as a page of its own, served by the API at /account (see
// vite.account.config.ts). The page's address is the API's, so its calls carry
// the browser's sign-in cookie.
import "@fontsource/archivo/latin-400.css";
import "@fontsource/archivo/latin-600.css";
import "@fontsource/archivo/latin-800.css";
import "../../styles.css";
import "../../styles/components.css";
import "../../styles/media.css";
import "./account.css";
import appIconSmall from "../../assets/app-icon-32.svg";
import { watchInput } from "../../lib/input-mode";
import { mountAccountSpace } from "./AccountSpace";
import { emailChangeReturn, httpPort, providerReturn } from "./http-port";

/** Where the page lives; signed out, the same address is the sign-in page. */
const HERE = "/account";

for (const id of ["brand-mark", "favicon"]) {
  const node = document.getElementById(id);
  if (node instanceof HTMLImageElement) node.src = appIconSmall;
  if (node instanceof HTMLLinkElement) node.href = appIconSmall;
}

watchInput();

const host = document.getElementById("account");
if (host) {
  // Read before the provider's answer, which takes the address's query away.
  const emailChanged = emailChangeReturn();
  mountAccountSpace(host, httpPort(), {
    onSignedOut: () => window.location.assign(HERE),
    startAt: window.location.hash.slice(1),
    cameBack: providerReturn(),
    emailChanged,
  });
}
