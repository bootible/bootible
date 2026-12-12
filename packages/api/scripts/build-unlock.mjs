// Bundles the phone's "send your saved passwords" script into a string the Worker
// serves at /link/unlock.js. The result is committed, because wrangler deploys
// the source as it stands; CI rebuilds it and fails when it has gone stale.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../src/link/unlock.bundle.ts");

const result = await build({
  entryPoints: [join(here, "../src/link/unlock/entry.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  write: false,
});
const js = result.outputFiles[0].text.trimEnd();

writeFileSync(
  out,
  `// Built by scripts/build-unlock.mjs from src/link/unlock/. Do not edit: run\n// \`npm run build:unlock -w @bootible/api\`.\nexport const UNLOCK_JS: string = ${JSON.stringify(js)};\n`,
);
console.log(`unlock.bundle.ts: ${js.length} characters`);
