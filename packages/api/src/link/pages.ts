/**
 * The pages a phone sees after scanning the code on a handheld: sign in, approve or
 * refuse, and a run-out notice. Plain HTML strings. Anything placed in a page is
 * escaped, and the id and the copy reach the one inline script through data-
 * attributes, never by building script text. The route sends a CSP that allows only
 * this script, by nonce, so there are no inline handlers and no outside files.
 */

export type Provider = "google" | "github" | "discord" | "twitch";

const PROVIDER_NAMES: Record<Provider, string> = {
  google: "Google",
  github: "GitHub",
  discord: "Discord",
  twitch: "Twitch",
};

const ALLOWED_DONE = "Allowed. You can put your phone down.";
const REFUSED_DONE = "Not allowed. Nothing was shared.";
const GONE = "This code has run out. Make a new one on your handheld.";
const OFFLINE = "Couldn't reach bootible. Check your connection and try again.";
const BUSY = "Too many tries. Wait a minute, then try again.";

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Tokens from DESIGN.md, dark by default and light when the phone asks for it.
const STYLE = `
:root{--bg:#0d0e12;--surface:#15171d;--raised:#1d2028;--line-strong:#6b7280;--ink:#eeecf3;--dim:#a3a8b4;--brand:#f5c400;--brand-line:#f5c400;--on-brand:#15130a;--danger:#ff6b6b}
@media (prefers-color-scheme:light){:root{--bg:#f2f3f6;--surface:#ffffff;--raised:#e8eaef;--ink:#15171d;--dim:#474c57;--brand-line:#7a5a00;--danger:#bd2630}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:400 16px/1.45 system-ui,'Segoe UI',sans-serif}
main{width:380px;max-width:100%;padding:24px}
h1{font-size:22px;font-weight:800;line-height:1.1;margin:0 0 16px}
p{margin:0 0 16px;color:var(--dim);overflow-wrap:anywhere}
label{display:block;font-size:14px;font-weight:600;margin:0 0 4px}
input{width:100%;min-height:48px;padding:12px;margin:0 0 16px;border-radius:8px;border:1px solid var(--line-strong);background:var(--raised);color:var(--ink);font:inherit}
button{width:100%;min-height:48px;padding:12px;margin:0 0 12px;border-radius:8px;border:1px solid var(--line-strong);background:var(--raised);color:var(--ink);font:inherit;font-weight:600;cursor:pointer}
button.primary{background:var(--brand);border-color:var(--brand-line);color:var(--on-brand)}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:3px solid var(--brand-line);outline-offset:2px}
.code{font:800 56px/1 ui-monospace,'JetBrains Mono',Consolas,monospace;letter-spacing:.12em;text-align:center;margin:8px 0 24px;color:var(--ink)}
.msg{min-height:1.45em;color:var(--danger);margin:0 0 12px}
.foot{font-size:14px;margin:16px 0 0}
`;

function shell(title: string, body: string, script = "", nonce = ""): string {
  const tag = script ? `<script nonce="${esc(nonce)}">${script}</script>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body>${body}${tag}</body></html>`;
}

const SIGN_IN_SCRIPT = `
(function () {
  var root = document.getElementById("app");
  var id = root.dataset.id;
  var msg = document.getElementById("msg");
  var say = function (t) { msg.textContent = t; };
  var post = function (path, body) {
    return fetch("/api/auth/" + path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  };
  var busy = function (form, on) {
    form.querySelectorAll("button").forEach(function (b) { b.disabled = on; });
  };
  // The server renders the approve page once the session cookie is set.
  var reload = function () { location.assign("/link/" + id); };
  var failed = function (form) { busy(form, false); say(root.dataset.offline); };
  // better-auth limits sign-in tries, and a server fault is not the person's mistake,
  // so only a plain refusal says the details are wrong.
  var refused = function (form, r, wrong) {
    busy(form, false);
    if (r.status === 429) { say(root.dataset.busy); return; }
    if (r.status >= 500) { say(root.dataset.offline); return; }
    say(wrong);
  };

  document.querySelectorAll("[data-provider]").forEach(function (b) {
    b.addEventListener("click", function () {
      say("");
      post("sign-in/social", { provider: b.dataset.provider, callbackURL: "/link/" + id })
        .then(function (r) {
          if (r.status === 429) { say(root.dataset.busy); return; }
          return r.json().then(function (d) { if (d && d.url) { location.href = d.url; } else { say(root.dataset.offline); } });
        })
        .catch(function () { say(root.dataset.offline); });
    });
  });

  var emailForm = document.getElementById("email-form");
  var codeForm = document.getElementById("code-form");

  emailForm.addEventListener("submit", function (e) {
    e.preventDefault();
    say("");
    busy(emailForm, true);
    post("sign-in/email", { email: document.getElementById("email").value, password: document.getElementById("password").value })
      .then(function (r) {
        if (r.status === 403) { busy(emailForm, false); say(root.dataset.verify); return; }
        if (!r.ok) { refused(emailForm, r, root.dataset.wrong); return; }
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (d && d.twoFactorRedirect) {
            emailForm.hidden = true;
            codeForm.hidden = false;
            document.getElementById("code").focus();
          } else { reload(); }
        });
      })
      .catch(function () { failed(emailForm); });
  });

  // A person who has lost their authenticator signs in with one of the backup
  // codes they saved when they set two-factor up. The same box takes either.
  var backup = false;
  var codeInput = document.getElementById("code");
  var codeSwitch = document.getElementById("code-switch");
  codeSwitch.addEventListener("click", function () {
    backup = !backup;
    say("");
    document.getElementById("code-label").textContent = backup ? codeForm.dataset.backupLabel : codeForm.dataset.totpLabel;
    codeSwitch.textContent = backup ? codeForm.dataset.backupSwitch : codeForm.dataset.totpSwitch;
    codeInput.value = "";
    if (backup) { codeInput.removeAttribute("maxlength"); } else { codeInput.setAttribute("maxlength", "6"); }
    codeInput.setAttribute("inputmode", backup ? "text" : "numeric");
    codeInput.setAttribute("autocomplete", backup ? "off" : "one-time-code");
    codeInput.focus();
  });

  codeForm.addEventListener("submit", function (e) {
    e.preventDefault();
    say("");
    busy(codeForm, true);
    post(backup ? "two-factor/verify-backup-code" : "two-factor/verify-totp", { code: codeInput.value.trim(), trustDevice: false })
      .then(function (r) {
        if (r.ok) { reload(); return; }
        refused(codeForm, r, backup ? root.dataset.badbackup : root.dataset.badcode);
      })
      .catch(function () { failed(codeForm); });
  });
})();
`;

const APPROVE_SCRIPT = `
(function () {
  var root = document.getElementById("app");
  var id = root.dataset.id;
  var msg = document.getElementById("msg");
  var buttons = document.querySelectorAll("[data-allow]");
  var finish = function (text) {
    document.getElementById("question").hidden = true;
    var out = document.getElementById("result");
    out.textContent = text;
    out.hidden = false;
  };
  var enable = function (on) { buttons.forEach(function (b) { b.disabled = !on; }); };

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      var allow = b.dataset.allow === "true";
      msg.textContent = "";
      enable(false);
      fetch("/api/link/" + id + "/decide", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ allow: allow }) })
        .then(function (r) {
          if (r.ok) { finish(allow ? root.dataset.allowed : root.dataset.refused); return; }
          if (r.status === 410) { finish(root.dataset.gone); return; }
          if (r.status === 401) { location.assign("/link/" + id); return; }
          enable(true);
          msg.textContent = root.dataset.offline;
        })
        .catch(function () { enable(true); msg.textContent = root.dataset.offline; });
    });
  });
})();
`;

export function signInPage(id: string, providers: readonly Provider[], nonce = ""): string {
  const social = providers
    .map(
      (p) =>
        `<button type="button" data-provider="${p}">Continue with ${PROVIDER_NAMES[p]}</button>`,
    )
    .join("\n    ");
  const body = `<main id="app" data-id="${esc(id)}" data-wrong="${esc("That email or password isn't right.")}" data-verify="${esc("Check your email for the link we sent, then sign in again.")}" data-badcode="${esc("That code didn't match. Try the next one your app shows.")}" data-badbackup="${esc("That backup code didn't match. Each code works once.")}" data-offline="${esc(OFFLINE)}" data-busy="${esc(BUSY)}">
  <h1>Sign in to bootible</h1>
  ${social}
  <form id="email-form">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="email" autocapitalize="none" required>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit" class="primary">Sign in</button>
  </form>
  <form id="code-form" hidden data-totp-label="6-digit code" data-backup-label="Backup code" data-totp-switch="Use a backup code" data-backup-switch="Use my authenticator app">
    <label for="code" id="code-label">6-digit code</label>
    <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
    <button type="submit" class="primary">Continue</button>
    <button type="button" id="code-switch">Use a backup code</button>
  </form>
  <p class="msg" id="msg" role="alert"></p>
  <p class="foot">No account yet? Make one in the bootible app on your PC.</p>
</main>`;
  return shell("Sign in to bootible", body, SIGN_IN_SCRIPT, nonce);
}

/** `email` is the signed-in account's; with none, the page names no account. */
export function approvePage(id: string, code: string, nonce = "", email = ""): string {
  const account = email ? `\n    <p>Signed in as ${esc(email)}</p>` : "";
  const body = `<main id="app" data-id="${esc(id)}" data-allowed="${esc(ALLOWED_DONE)}" data-refused="${esc(REFUSED_DONE)}" data-gone="${esc(GONE)}" data-offline="${esc(OFFLINE)}" data-busy="${esc(BUSY)}">
  <div id="question">
    <h1>Allow this device?</h1>${account}
    <p>A device wants to read your saved profiles for one hour. It can't change them, and it can't see your saved passwords.</p>
    <p>Does the device show this code?</p>
    <div class="code">${esc(code)}</div>
    <button type="button" class="primary" data-allow="true">Yes, allow</button>
    <button type="button" data-allow="false">No</button>
    <p class="msg" id="msg" role="alert"></p>
  </div>
  <p id="result" hidden></p>
</main>`;
  return shell("Allow this device?", body, APPROVE_SCRIPT, nonce);
}

export function donePage(allowed: boolean): string {
  return shell(
    allowed ? "Allowed" : "Not allowed",
    `<main><p>${esc(allowed ? ALLOWED_DONE : REFUSED_DONE)}</p></main>`,
  );
}

export function goneLinkPage(): string {
  return shell("This code has run out", `<main><p>${esc(GONE)}</p></main>`);
}
