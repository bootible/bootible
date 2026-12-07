// The page on bootible.dev is the desktop app's own markup with the parts only
// the app has taken out: accounts, the two screens that reach a device over the
// network, and the controls around them. One markup, so the wizard cannot drift.

/** Screens that need the desktop app: sign-in, and reaching a device. */
const APP_ONLY_VIEWS = [
  "welcome",
  "synckey",
  "verifymail",
  "twofa",
  "twofasetup",
  "watch",
  "verify",
] as const;

export const WEB_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  // A GitHub user's public keys, and the bootible API the page links to an account through.
  "connect-src 'self' https://api.github.com https://api.bootible.dev https://api.staging.bootible.dev",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const DESCRIPTION =
  "Choose what your handheld gets, then download one script that sets it up. It shows what it will do and waits for you before it changes anything.";

const ANDROID_NOTE =
  '<p class="setup-note">Android handhelds are set up from the bootible desktop app, over a USB cable.</p>';

function swap(html: string, pattern: RegExp, replacement: string, what: string): string {
  if (!pattern.test(html)) throw new Error(`web page: could not find ${what} in the app markup`);
  return html.replace(pattern, replacement);
}

/** The app's index.html, made into the page served at bootible.dev/setup.
 *  Throws when a part it removes is no longer there, so a change to the app's
 *  markup cannot quietly put a sign-in form on the web. `csp` is left out while
 *  developing: the dev server needs its own inline script. */
export function webHtml(appHtml: string, options: { csp: boolean }): string {
  let html = appHtml;
  for (const view of APP_ONLY_VIEWS) {
    html = swap(
      html,
      new RegExp(`\\s*(<!--[^>]*-->\\s*)?<main class="[^"]*" data-view="${view}"[\\s\\S]*?</main>`),
      "",
      `the ${view} screen`,
    );
  }
  const cuts: [RegExp, string][] = [
    [/\s*<button class="acct-btn"[\s\S]*?<\/button>/, "the account button"],
    [/\s*<div class="acct-menu"[\s\S]*?<\/div>/, "the account menu"],
    [
      /\s*<dialog class="shell-dialog" id="signout-dialog"[\s\S]*?<\/dialog>/,
      "the sign-out dialog",
    ],
    [/\s*(<!--[^>]*-->\s*)?<div class="boot-wait"[\s\S]*?<\/div>/, "the connecting panel"],
    [/\s*<button[^>]*data-verify-existing[^>]*>[\s\S]*?<\/button>/, "the verify button"],
    [/\s*<button[^>]*data-action="open-artifact"[^>]*>[\s\S]*?<\/button>/, "the open-files button"],
  ];
  for (const [pattern, what] of cuts) html = swap(html, pattern, "", what);

  html = swap(
    html,
    /<title>[^<]*<\/title>/,
    "<title>Set up your handheld — bootible</title>",
    "the title",
  );
  html = swap(
    html,
    /<body data-view="welcome">/,
    '<body data-view="platform" class="web">',
    "the body tag",
  );
  html = swap(html, /src="\.\/src\/main\.ts"/, 'src="./src/web/main.ts"', "the script tag");
  html = swap(
    html,
    /(<div class="method-list platform-list"><\/div>)/,
    `$1\n          ${ANDROID_NOTE}`,
    "the platform list",
  );
  const policy = options.csp
    ? `\n    <meta http-equiv="Content-Security-Policy" content="${WEB_CSP}" />`
    : "";
  return swap(
    html,
    /(<meta name="viewport"[^>]*>)/,
    `$1\n    <meta name="description" content="${DESCRIPTION}" />${policy}`,
    "the viewport tag",
  );
}
