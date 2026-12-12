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

const madeUpApi: Plugin = {
  name: "bootible-account-made-up-api",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/api/")) return next();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(req.url === "/api/account/overview" ? madeUpAccount() : { ok: true }));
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
