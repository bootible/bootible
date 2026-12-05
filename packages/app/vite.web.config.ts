import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
// Relative, not "@bootible/core": the package exports raw TypeScript, which the
// config loader only compiles for files it reaches by path.
import { loadRegistry } from "../core/src/registry";
import { webHtml } from "./src/renderer/src/web/html";

// Builds the page served at bootible.dev/setup from the desktop app's own
// renderer (see src/renderer/src/web). Cloudflare Pages serves `cloudflare/`
// as it is, with no build step, so the output is written there and committed.
//
//   npm run build:web -w @bootible/app     writes cloudflare/setup/
//   npm run dev:web -w @bootible/app       http://localhost:5198/setup/

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");

const registry = loadRegistry(
  join(repo, "registry/devices"),
  JSON.parse(readFileSync(join(repo, "schemas/device.schema.json"), "utf8")),
);

export default defineConfig(({ command }) => ({
  root: join(here, "src/renderer"),
  base: "/setup/",
  define: { __REGISTRY__: JSON.stringify(registry) },
  plugins: [
    {
      name: "bootible-web-page",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => webHtml(html, { csp: command === "build" }),
      },
    },
  ],
  build: {
    outDir: join(repo, "cloudflare/setup"),
    emptyOutDir: true,
    // Stable names: the files are committed, so a rebuild that changes nothing
    // changes no file names either.
    rollupOptions: {
      output: {
        entryFileNames: "assets/setup.js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  server: { port: 5198, strictPort: true },
}));
