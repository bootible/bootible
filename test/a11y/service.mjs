// A stand-in for the bootible account service, on this machine only, so the walk
// can sign in and reach the screens that need an account: the sync key and the
// Account screen. It knows one made-up account, which starts with no sync key and
// no two-step sign-in, and has one passkey, two linked providers and two sign-ins.
// Nothing here is a real credential.
import { createServer } from "node:http";

export const ACCOUNT = {
  email: "player@example.test",
  password: "not-a-real-password",
  // What the walk sets as the sync passphrase, so the Account screen can open the key.
  syncPassphrase: "stand-in sync passphrase",
};
const TOKEN = "a11y-walk-token";
const USER = { id: "a11y-walk", email: ACCOUNT.email };
// An example key from the TOTP specification's test material, not a secret.
const TOTP_URI =
  "otpauth://totp/bootible:player%40example.test?secret=GEZDGNBVGY3TQOJQ&issuer=bootible";
const BACKUP_CODES = ["aaaa-1111", "bbbb-2222", "cccc-3333", "dddd-4444", "eeee-5555"];

// What the Account screen lists. Made up, and dated a little in the past.
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const PASSKEYS = [{ id: "pk-1", name: "Pixel 8", synced: true, createdAt: ago(40) }];
const LINKED = ["google", "github"];
const OFFERED = ["google", "github", "discord", "twitch"];

/** Start the service on a free port. Returns its address and a way to stop it. */
export async function startService() {
  let keys = null;
  let twoFactor = false;
  let signIns = [
    {
      id: "si-this",
      device: "bootible app on Windows",
      startedAt: ago(0),
      lastUsedAt: ago(0),
      current: true,
    },
    {
      id: "si-phone",
      device: "Firefox on Android",
      startedAt: ago(12),
      lastUsedAt: ago(2),
      current: false,
    },
  ];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const reply = (status, body, headers = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      const sent = () => {
        try {
          return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        } catch {
          return {};
        }
      };
      const route = `${req.method} ${req.url.split("?")[0]}`;
      const signedIn = req.headers.authorization === `Bearer ${TOKEN}`;
      if (route === "POST /api/auth/sign-in/email") {
        return reply(200, { user: USER }, { "set-auth-token": TOKEN });
      }
      if (!signedIn) return reply(401, { message: "Not signed in." });
      // The account's password, as the account system checks it.
      const proved = () => sent().password === ACCOUNT.password;
      const wrong = () => reply(403, { error: "wrong_password" });

      if (route === "GET /api/auth/get-session") return reply(200, { user: USER });
      if (route === "GET /api/profiles") return reply(200, []);
      if (route === "GET /api/keys") return keys ? reply(200, keys) : reply(404, {});
      if (route === "PUT /api/keys") {
        const body = sent();
        // As the service does: the Account screen saves only over the copy it read.
        if (typeof body.expect_updated_at === "number") {
          if (!keys || keys.updated_at !== body.expect_updated_at) {
            return reply(409, { error: "changed" });
          }
          const { expect_updated_at, ...rest } = body;
          keys = { ...rest, updated_at: Math.max(Date.now(), expect_updated_at + 1) };
          return reply(200, { ok: true, updated_at: keys.updated_at });
        }
        keys = { ...body, updated_at: typeof body.updated_at === "number" ? body.updated_at : Date.now() };
        return reply(200, { ok: true });
      }

      // The Account screen (Manage account), through the app's main process.
      if (route === "GET /api/account/overview") {
        return reply(200, {
          email: ACCOUNT.email,
          hasPassword: true,
          twoFactor,
          syncPassphrase: keys !== null,
          canAddPasskey: true,
          passkeys: PASSKEYS,
          providers: OFFERED.map((id) => ({ id, linked: LINKED.includes(id) })),
          signIns,
        });
      }
      if (route === "POST /api/auth/two-factor/enable") {
        return proved() ? reply(200, { totpURI: TOTP_URI, backupCodes: BACKUP_CODES }) : wrong();
      }
      if (route === "POST /api/auth/two-factor/verify-totp") {
        twoFactor = true;
        return reply(200, {}, { "set-auth-token": TOKEN });
      }
      if (route === "POST /api/auth/two-factor/disable") {
        if (!proved()) return wrong();
        twoFactor = false;
        return reply(200, {});
      }
      if (route === "POST /api/auth/two-factor/generate-backup-codes") {
        return proved() ? reply(200, { backupCodes: BACKUP_CODES }) : wrong();
      }
      if (route === "POST /api/auth/change-password") {
        return sent().currentPassword === ACCOUNT.password
          ? reply(200, {}, { "set-auth-token": TOKEN })
          : reply(400, { code: "INVALID_PASSWORD" });
      }
      if (route === "POST /api/account/email/change") return proved() ? reply(200, {}) : wrong();
      if (route === "POST /api/account/password/set") return reply(400, { error: "stale" });
      if (route === "POST /api/account/passkeys/remove") return proved() ? reply(200, {}) : wrong();
      if (route === "POST /api/account/providers/unlink") return proved() ? reply(200, {}) : wrong();
      if (route === "POST /api/account/sign-ins/end") {
        const { id } = sent();
        signIns = signIns.filter((s) => s.current || s.id !== id);
        return reply(200, {});
      }
      if (route === "POST /api/account/sign-ins/end-others") {
        signIns = signIns.filter((s) => s.current);
        return reply(200, {});
      }
      // Never deleted: the walk only opens the question and keeps the account.
      if (route === "DELETE /api/account") return wrong();
      return reply(404, { message: `The stand-in service has no ${route}.` });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}
