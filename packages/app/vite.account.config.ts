import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

// Builds the account space (src/renderer/src/features/account) as a page of its
// own. The API Worker serves it at /account, from its ASSETS binding, so the
// output goes into the API package and is not committed: wrangler builds it
// before a deploy (packages/api/wrangler.jsonc).
//
//   npm run build:account -w @bootible/api    writes packages/api/dist/site/account/
//   npm run dev:account -w @bootible/app      http://localhost:5199/account/account.html
//
// The dev server has no API behind it, so it answers the page's calls itself
// with a made-up account. Nothing it is told is kept.

const here = dirname(fileURLToPath(import.meta.url));

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

const madeUpAccount = () => ({
  email: "you@example.com",
  hasPassword: true,
  twoFactor: false,
  syncPassphrase: true,
  providers: [
    { id: "google", linked: true },
    { id: "github", linked: false },
    { id: "discord", linked: false },
    { id: "twitch", linked: false },
  ],
  canAddPasskey: true,
  passkeys: [
    { id: "pk-1", name: null, synced: true, createdAt: daysAgo(1) },
    { id: "pk-2", name: null, synced: false, createdAt: daysAgo(40) },
  ],
  signIns: [
    {
      id: "s-1",
      device: "Chrome on Windows",
      startedAt: daysAgo(0),
      lastUsedAt: daysAgo(0),
      current: true,
    },
    {
      id: "s-2",
      device: "Safari on iPhone",
      startedAt: daysAgo(12),
      lastUsedAt: daysAgo(2),
      current: false,
    },
    {
      id: "s-3",
      device: "The bootible app",
      startedAt: daysAgo(30),
      lastUsedAt: daysAgo(3),
      current: false,
    },
  ],
});

/** What the made-up account answers; anything else just goes through. */
const madeUpAnswers: Record<string, unknown> = {
  get "/api/account/overview"() {
    return madeUpAccount();
  },
  "/api/auth/two-factor/enable": {
    totpURI: "otpauth://totp/bootible:you@example.com?secret=JBSWY3DPEHPK3PXP&issuer=bootible",
    backupCodes: ["k2f8-x9qd", "m4tn-7wpa", "c6hv-3zre", "p9sb-5jyl", "t3gk-8nuc", "w7dm-2fxh"],
  },
  "/api/auth/two-factor/generate-backup-codes": {
    backupCodes: ["a1b2-c3d4", "e5f6-g7h8", "j9k1-m2n3", "p4q5-r6s7", "t8u9-v1w2", "x3y4-z5a6"],
  },
};

const madeUpApi: Plugin = {
  name: "bootible-account-made-up-api",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/api/")) return next();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(madeUpAnswers[req.url] ?? { ok: true }));
    });
  },
};

export default defineConfig({
  root: join(here, "src/renderer"),
  base: "/account/",
  plugins: [madeUpApi],
  build: {
    outDir: join(here, "../api/dist/site/account"),
    emptyOutDir: true,
    rollupOptions: { input: join(here, "src/renderer/account.html") },
  },
  server: { port: 5199, strictPort: true },
});
