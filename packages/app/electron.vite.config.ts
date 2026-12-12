import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

// @bootible/core exports raw TypeScript (exports -> ./src/index.ts), so it must
// be BUNDLED into the main/preload output rather than externalized — Electron
// can't require a .ts file. Its transitive npm deps (ajv, yaml) get bundled in
// alongside it; electron and node:* stay external. The plugin only externalizes
// the app's own declared dependencies, so excluding core pulls it into the bundle.
const bundleCore = externalizeDepsPlugin({ exclude: ["@bootible/core"] });

// Bake the API base when BOOTIBLE_API_BASE is set at BUILD time (e.g. a staging
// build); otherwise leave the runtime `process.env.BOOTIBLE_API_BASE ?? prod`
// lookup in cloud.ts intact so a normal build defaults to production.
const apiBase = process.env.BOOTIBLE_API_BASE;
const apiDefine = apiBase
  ? { "process.env.BOOTIBLE_API_BASE": JSON.stringify(apiBase) }
  : undefined;

export default defineConfig({
  main: {
    plugins: [bundleCore],
    define: apiDefine,
    build: {
      rollupOptions: {
        // The macOS and Linux writers run as their own processes in Node mode
        // (mac-writer-runner.ts, linux-writer-runner.ts), so they are entries beside
        // the main process. They share chunks with it; none of them may import
        // Electron, which the Mac and Linux host smoke tests check by starting them.
        input: {
          index: resolve(__dirname, "src/main/index.ts"),
          "mac-writer-runner": resolve(__dirname, "src/main/mac-writer-runner.ts"),
          "linux-writer-runner": resolve(__dirname, "src/main/linux-writer-runner.ts"),
        },
      },
    },
  },
  preload: { plugins: [bundleCore] },
  renderer: {},
});
