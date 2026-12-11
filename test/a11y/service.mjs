// A stand-in for the bootible account service, on this machine only, so the walk
// can sign in and reach the screens that need an account: the sync key and
// two-step setup. It knows one made-up account, which has no sync key and no
// two-step sign-in. Nothing here is a real credential.
import { createServer } from "node:http";

export const ACCOUNT = { email: "player@example.test", password: "not-a-real-password" };
const TOKEN = "a11y-walk-token";
const USER = { id: "a11y-walk", email: ACCOUNT.email, twoFactorEnabled: false };
// An example key from the TOTP specification's test material, not a secret.
const TOTP_URI = "otpauth://totp/bootible:player%40example.test?secret=GEZDGNBVGY3TQOJQ&issuer=bootible";
const BACKUP_CODES = ["aaaa-1111", "bbbb-2222", "cccc-3333", "dddd-4444", "eeee-5555"];

/** Start the service on a free port. Returns its address and a way to stop it. */
export async function startService() {
  let keys = null;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const reply = (status, body, headers = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      const route = `${req.method} ${req.url.split("?")[0]}`;
      const signedIn = req.headers.authorization === `Bearer ${TOKEN}`;
      if (route === "POST /api/auth/sign-in/email") {
        return reply(200, { user: USER }, { "set-auth-token": TOKEN });
      }
      if (!signedIn) return reply(401, { message: "Not signed in." });
      if (route === "GET /api/auth/get-session") return reply(200, { user: USER });
      if (route === "GET /api/keys") return keys ? reply(200, keys) : reply(404, {});
      if (route === "PUT /api/keys") {
        keys = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        return reply(200, {});
      }
      if (route === "GET /api/profiles") return reply(200, []);
      if (route === "POST /api/auth/two-factor/enable") {
        return reply(200, { totpURI: TOTP_URI, backupCodes: BACKUP_CODES });
      }
      if (route === "POST /api/auth/two-factor/verify-totp") return reply(200, {});
      return reply(404, { message: `The stand-in service has no ${route}.` });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}
