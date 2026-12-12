/**
 * The pages a phone sees after scanning the code on a handheld: sign in, approve or
 * refuse, and a run-out notice. Plain HTML strings. Anything placed in a page is
 * escaped, and the id and the copy reach the one inline script through data-
 * attributes, never by building script text. The route sends a CSP that allows only
 * this script, by nonce, so there are no inline handlers and no outside files.
 *
 * The approve page also loads /link/unlock.js, built from ./unlock: the step
 * that sends saved passwords to the handheld, locked so the server cannot read
 * them. The handheld's one-time key arrives after the # of the address.
 *
 * Passkeys: the sign-in page takes one, and the approve page offers to add one
 * to the phone once the device is allowed. Both use the browser's own JSON
 * helpers, and a phone without them is never shown the buttons. The passkeys
 * page (/passkeys) lists the account's passkeys, adds one and removes one.
 */

export type Provider = "google" | "github" | "discord" | "twitch";

/** Where the approve page's second script is served. */
export const UNLOCK_PATH = "/link/unlock.js";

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
const DOWN = "You can put your phone down.";
const SENT_DONE = `Allowed, with your saved passwords. ${DOWN}`;
const NONE_DONE = `Allowed. None of your profiles has a saved password, so nothing more was sent. ${DOWN}`;
const CANNOT_DONE = `Allowed. This phone couldn't open your passwords, so your handheld's script will ask for them. ${DOWN}`;
const LATE_DONE = `Allowed, but your handheld had stopped waiting for your passwords. Its script will ask for them. ${DOWN}`;
const WRONG_PASSPHRASE = "That passphrase didn't open your passwords. Try again.";
const WORKING = "Opening your passwords…";
const PASSKEY_UNKNOWN = "bootible doesn't know that passkey. Sign in another way.";
const PASSKEY_STOPPED = "No passkey was used. Try again, or sign in another way.";
const PASSKEY_ADDED = "Passkey added. Next time, choose Use a passkey.";
const PASSKEY_HAVE = "This phone already has a passkey for bootible.";
const PASSKEY_NOT_ADDED = "No passkey was added.";
const PASSKEY_STALE = "Sign in again to add a passkey.";
/** Kept in the tab by the sign-in page, so the approve page does not offer one again. */
const PASSKEY_USED = "bootible-passkey-used";
/** Where the passkeys page is served. */
export const PASSKEYS_PATH = "/passkeys";
const PASSKEY_OFFER_TITLE = "Skip the password next time?";
const PASSKEY_OFFER_BODY =
  "Add a passkey, and this phone signs you in to bootible with its fingerprint, face or screen lock.";
const NOT_REMOVED = "Couldn't remove that passkey. Try again.";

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
button,a.button{display:block;width:100%;min-height:48px;text-align:center;text-decoration:none;padding:12px;margin:0 0 12px;border-radius:8px;border:1px solid var(--line-strong);background:var(--raised);color:var(--ink);font:inherit;font-weight:600;cursor:pointer}
button.primary,a.button.primary{background:var(--brand);border-color:var(--brand-line);color:var(--on-brand)}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:3px solid var(--brand-line);outline-offset:2px}
.code{font:800 56px/1 ui-monospace,'JetBrains Mono',Consolas,monospace;letter-spacing:.12em;text-align:center;margin:8px 0 24px;color:var(--ink)}
.msg{min-height:1.45em;color:var(--danger);margin:0 0 12px}
.foot{font-size:14px;margin:16px 0 0}
ul{list-style:none;margin:0 0 16px;padding:0}
li{padding:12px;margin:0 0 12px;border-radius:8px;border:1px solid var(--line-strong);background:var(--surface)}
li p{margin:0 0 12px}
li .name{color:var(--ink);font-weight:600;margin:0}
li button:last-child{margin:0}
`;

function shell(title: string, body: string, script = "", nonce = "", file = ""): string {
  const inline = script ? `<script nonce="${esc(nonce)}">${script}</script>` : "";
  const tag = file ? `${inline}<script src="${esc(file)}" defer></script>` : inline;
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
  // The handheld's one-time key rides after the #. Signing in reloads this page,
  // and a provider takes it away altogether, so the key waits in this tab.
  var key = /[#&]k=([A-Za-z0-9_-]{87})(?:&|$)/.exec(location.hash);
  if (key) { try { sessionStorage.setItem("bootible-link-key:" + id, key[1]); } catch (e) {} }
  var post = function (path, body) {
    return fetch("/api/auth/" + path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  };
  var busy = function (form, on) {
    form.querySelectorAll("button").forEach(function (b) { b.disabled = on; });
  };
  // The server renders the approve page once the session cookie is set.
  var reload = function () { location.assign(root.dataset.next); };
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
      post("sign-in/social", { provider: b.dataset.provider, callbackURL: root.dataset.next })
        .then(function (r) {
          if (r.status === 429) { say(root.dataset.busy); return; }
          return r.json().then(function (d) { if (d && d.url) { location.href = d.url; } else { say(root.dataset.offline); } });
        })
        .catch(function () { say(root.dataset.offline); });
    });
  });

  var passkey = document.getElementById("passkey");
  var PKC = window.PublicKeyCredential;
  if (PKC && PKC.parseRequestOptionsFromJSON && navigator.credentials) {
    passkey.hidden = false;
    passkey.addEventListener("click", function () {
      say("");
      passkey.disabled = true;
      var stop = function (t) { passkey.disabled = false; say(t); };
      var refusedBy = function (r, wrong) {
        if (r.status === 429) { stop(root.dataset.busy); return; }
        if (r.status >= 500) { stop(root.dataset.offline); return; }
        stop(wrong);
      };
      fetch("/api/auth/passkey/generate-authenticate-options", { credentials: "same-origin" })
        .then(function (r) {
          if (!r.ok) { refusedBy(r, root.dataset.offline); return; }
          return r.json().then(function (options) {
            return navigator.credentials.get({ publicKey: PKC.parseRequestOptionsFromJSON(options) }).then(function (made) {
              return post("passkey/verify-authentication", { response: made.toJSON() }).then(function (v) {
                if (!v.ok) { refusedBy(v, root.dataset.passkeyUnknown); return; }
                try { sessionStorage.setItem(root.dataset.passkeyUsed, "1"); } catch (e) {}
                reload();
              });
            }, function () { stop(root.dataset.passkeyStopped); });
          });
        })
        .catch(function () { stop(root.dataset.offline); });
    });
  }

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
  // Adding a passkey is offered once the device is allowed, to a phone that can
  // make one and did not just sign in with one.
  var offer = document.getElementById("passkey-offer");
  var PKC = window.PublicKeyCredential;
  var used = false;
  try { used = !!offer && sessionStorage.getItem(offer.dataset.used) === "1"; } catch (e) {}
  var canAdd = !!(offer && !used && PKC && PKC.parseCreationOptionsFromJSON && navigator.credentials);
  var allowed = false;
  var finish = function (text) {
    document.getElementById("question").hidden = true;
    var out = document.getElementById("result");
    out.textContent = text;
    out.hidden = false;
    if (allowed && canAdd) { offer.hidden = false; }
  };
  var add = document.getElementById("passkey-add");
  if (canAdd && add) {
    var addMsg = document.getElementById("passkey-msg");
    add.addEventListener("click", function () {
      addMsg.textContent = "";
      add.disabled = true;
      var stop = function (t) { add.disabled = false; addMsg.textContent = t; };
      var refusedBy = function (r) {
        if (r.status === 429) { stop(root.dataset.busy); return; }
        if (r.status === 401 || r.status === 403) { stop(offer.dataset.stale); return; }
        stop(r.status >= 500 ? root.dataset.offline : offer.dataset.notAdded);
      };
      fetch("/api/auth/passkey/generate-register-options?authenticatorAttachment=platform", { credentials: "same-origin" })
        .then(function (r) {
          if (!r.ok) { refusedBy(r); return; }
          return r.json().then(function (options) {
            return navigator.credentials.create({ publicKey: PKC.parseCreationOptionsFromJSON(options) }).then(function (made) {
              return fetch("/api/auth/passkey/verify-registration", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ response: made.toJSON() }) }).then(function (v) {
                if (!v.ok) { refusedBy(v); return; }
                offer.hidden = true;
                var done = document.getElementById("passkey-done");
                done.textContent = offer.dataset.added;
                done.hidden = false;
              });
            }, function (err) { stop(err && err.name === "InvalidStateError" ? offer.dataset.have : offer.dataset.notAdded); });
          });
        })
        .catch(function () { stop(root.dataset.offline); });
    });
  }
  var enable = function (on) { buttons.forEach(function (b) { b.disabled = !on; }); };

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      var allow = b.dataset.allow === "true";
      msg.textContent = "";
      enable(false);
      fetch("/api/link/" + id + "/decide", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ allow: allow }) })
        .then(function (r) {
          allowed = r.ok && allow;
          if (r.ok && allow && window.bootibleUnlock) { window.bootibleUnlock(finish, root.dataset.allowed); return; }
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

/** `next` is where a signed-in person lands: the approve page for `id` unless given. */
export function signInPage(
  id: string,
  providers: readonly Provider[],
  nonce = "",
  next = `/link/${id}`,
): string {
  const social = providers
    .map(
      (p) =>
        `<button type="button" data-provider="${p}">Continue with ${PROVIDER_NAMES[p]}</button>`,
    )
    .join("\n    ");
  const body = `<main id="app" data-id="${esc(id)}" data-next="${esc(next)}" data-wrong="${esc("That email or password isn't right.")}" data-verify="${esc("Check your email for the link we sent, then sign in again.")}" data-badcode="${esc("That code didn't match. Try the next one your app shows.")}" data-badbackup="${esc("That backup code didn't match. Each code works once.")}" data-offline="${esc(OFFLINE)}" data-busy="${esc(BUSY)}" data-passkey-unknown="${esc(PASSKEY_UNKNOWN)}" data-passkey-stopped="${esc(PASSKEY_STOPPED)}" data-passkey-used="${PASSKEY_USED}">
  <h1>Sign in to bootible</h1>
  <button type="button" id="passkey" hidden>Use a passkey</button>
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

/**
 * Where the approve page's offer of a passkey leads. "here": the page adds one
 * itself. "page": a link to the passkeys page, for a sign-in too old for the
 * server to take one from, where the person signs in again first. "none": no offer.
 */
export type PasskeyOffer = "here" | "page" | "none";

/** `email` is the signed-in account's; with none, the page names no account. */
export function approvePage(
  id: string,
  code: string,
  nonce = "",
  email = "",
  passkeyOffer: PasskeyOffer = "none",
): string {
  const account = email ? `\n    <p>Signed in as ${esc(email)}</p>` : "";
  const action =
    passkeyOffer === "here"
      ? `<button type="button" class="primary" id="passkey-add">Add a passkey</button>
    <p class="msg" id="passkey-msg" role="alert"></p>`
      : `<a class="button primary" href="${PASSKEYS_PATH}">Add a passkey</a>`;
  const offer =
    passkeyOffer === "none"
      ? ""
      : `
  <div id="passkey-offer" hidden data-used="${PASSKEY_USED}" data-added="${esc(PASSKEY_ADDED)}" data-have="${esc(PASSKEY_HAVE)}" data-not-added="${esc(PASSKEY_NOT_ADDED)}" data-stale="${esc(PASSKEY_STALE)}">
    <h1>${esc(PASSKEY_OFFER_TITLE)}</h1>
    <p>${esc(PASSKEY_OFFER_BODY)}</p>
    ${action}
  </div>
  <p id="passkey-done" hidden></p>`;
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
  <form id="unlock" hidden data-sent="${esc(SENT_DONE)}" data-none="${esc(NONE_DONE)}" data-cannot="${esc(CANNOT_DONE)}" data-gone="${esc(LATE_DONE)}" data-wrong="${esc(WRONG_PASSPHRASE)}" data-working="${esc(WORKING)}">
    <h1>Send your saved passwords too?</h1>
    <p>Your handheld can then set them without asking you to type. They are locked on this phone for that one handheld. bootible can't read them.</p>
    <label for="passphrase">Sync passphrase</label>
    <input id="passphrase" name="sync-passphrase" type="password" autocomplete="off" autocapitalize="none" required>
    <button type="submit" class="primary">Send passwords</button>
    <button type="button" id="unlock-skip">Not now</button>
    <p class="msg" id="unlock-msg" role="alert"></p>
    <p class="foot">Forgot it? Use your recovery code in the bootible app on your PC.</p>
  </form>
  <p id="result" hidden></p>${offer}
</main>`;
  return shell("Allow this device?", body, APPROVE_SCRIPT, nonce, UNLOCK_PATH);
}

const PASSKEYS_SCRIPT = `
(function () {
  var root = document.getElementById("app");
  var msg = document.getElementById("msg");
  var say = function (t) { msg.textContent = t; };
  var again = function () { location.assign(root.dataset.here); };
  var post = function (path, body) {
    return fetch("/api/auth/" + path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  };
  var failed = function (r, other) {
    if (r.status === 429) { say(root.dataset.busy); return; }
    if (r.status === 401) { again(); return; }
    say(r.status >= 500 ? root.dataset.offline : other);
  };

  // Signing out and coming back shows the sign-in page, then this page again.
  document.querySelectorAll("[data-sign-out]").forEach(function (b) {
    b.addEventListener("click", function () {
      say("");
      b.disabled = true;
      post("sign-out", {})
        .then(function (r) { if (r.ok) { again(); return; } b.disabled = false; failed(r, root.dataset.offline); })
        .catch(function () { b.disabled = false; say(root.dataset.offline); });
    });
  });

  // Remove asks once more, on the row itself, before anything is removed.
  document.querySelectorAll("li[data-passkey]").forEach(function (row) {
    var remove = row.querySelector("[data-remove]");
    var confirm = row.querySelector("[data-confirm]");
    var yes = row.querySelector("[data-yes]");
    remove.addEventListener("click", function () { say(""); remove.hidden = true; confirm.hidden = false; yes.focus(); });
    row.querySelector("[data-keep]").addEventListener("click", function () { confirm.hidden = true; remove.hidden = false; remove.focus(); });
    yes.addEventListener("click", function () {
      say("");
      yes.disabled = true;
      post("passkey/delete-passkey", { id: row.dataset.passkey })
        .then(function (r) { if (r.ok) { again(); return; } yes.disabled = false; failed(r, root.dataset.notRemoved); })
        .catch(function () { yes.disabled = false; say(root.dataset.offline); });
    });
  });

  var add = document.getElementById("passkey-add");
  if (!add) { return; }
  var PKC = window.PublicKeyCredential;
  if (!(PKC && PKC.parseCreationOptionsFromJSON && navigator.credentials)) {
    document.getElementById("cannot").hidden = false;
    return;
  }
  add.hidden = false;
  add.addEventListener("click", function () {
    say("");
    add.disabled = true;
    var stop = function (t) { add.disabled = false; say(t); };
    var refusedBy = function (r) {
      if (r.status === 403) { stop(root.dataset.stale); return; }
      add.disabled = false;
      failed(r, root.dataset.notAdded);
    };
    fetch("/api/auth/passkey/generate-register-options?authenticatorAttachment=platform", { credentials: "same-origin" })
      .then(function (r) {
        if (!r.ok) { refusedBy(r); return; }
        return r.json().then(function (options) {
          return navigator.credentials.create({ publicKey: PKC.parseCreationOptionsFromJSON(options) }).then(function (made) {
            return post("passkey/verify-registration", { response: made.toJSON() }).then(function (v) {
              if (!v.ok) { refusedBy(v); return; }
              again();
            });
          }, function (err) { stop(err && err.name === "InvalidStateError" ? root.dataset.have : root.dataset.notAdded); });
        });
      })
      .catch(function () { stop(root.dataset.offline); });
  });
})();
`;

/** One of the account's passkeys, as the passkeys page shows it. */
export interface PasskeyRow {
  id: string;
  name: string | null;
  /** True when the phone's maker keeps it on the person's other devices too. */
  synced: boolean;
  /** When it was added, as the database holds it; null when unknown. */
  createdAt: string | null;
}

function addedOn(createdAt: string | null): string {
  const at = createdAt ? new Date(createdAt) : null;
  if (!at || Number.isNaN(at.getTime())) return "";
  const day = at.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return `Added ${day}. `;
}

/**
 * The account's passkeys: each with Remove, and a way to add one. `recent` is
 * whether the sign-in is new enough for the server to take a new passkey; when
 * it is not, the page offers to sign in again in place of Add a passkey.
 */
export function passkeysPage(
  email: string,
  passkeys: readonly PasskeyRow[],
  recent: boolean,
  nonce = "",
): string {
  const rows = passkeys
    .map(
      (p) => `<li data-passkey="${esc(p.id)}">
      <p class="name">${esc(p.name || "Passkey")}</p>
      <p>${esc(addedOn(p.createdAt))}${p.synced ? "Kept on your other devices too." : "On one device only."}</p>
      <button type="button" data-remove>Remove</button>
      <div data-confirm hidden>
        <p>Remove this passkey? You won't be able to sign in to bootible with it.</p>
        <button type="button" data-yes>Yes, remove</button>
        <button type="button" data-keep>Keep it</button>
      </div>
    </li>`,
    )
    .join("\n    ");
  const list = passkeys.length
    ? `<ul>
    ${rows}
  </ul>`
    : "<p>No passkeys yet.</p>";
  const add = recent
    ? `<p>${esc(PASSKEY_OFFER_BODY)}</p>
  <button type="button" class="primary" id="passkey-add" hidden>Add a passkey</button>
  <p id="cannot" hidden>This browser can't make passkeys. Open this page in your phone's own browser.</p>`
    : `<p>To add a passkey, sign in again first.</p>
  <button type="button" class="primary" data-sign-out>Sign in again</button>`;
  const account = email ? `\n  <p>Signed in as ${esc(email)}</p>` : "";
  const body = `<main id="app" data-here="${PASSKEYS_PATH}" data-offline="${esc(OFFLINE)}" data-busy="${esc(BUSY)}" data-have="${esc(PASSKEY_HAVE)}" data-not-added="${esc(PASSKEY_NOT_ADDED)}" data-stale="${esc(PASSKEY_STALE)}" data-not-removed="${esc(NOT_REMOVED)}">
  <h1>Your passkeys</h1>${account}
  ${list}
  ${add}
  <p class="msg" id="msg" role="alert"></p>
  <button type="button" data-sign-out>Sign out</button>
</main>`;
  return shell("Your passkeys", body, PASSKEYS_SCRIPT, nonce);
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
