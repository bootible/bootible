// Adds the open-copy check to electron-builder's portable launcher script before
// the exe is built. Run by `npm run dist`; see src/packaging/portable-launcher.ts.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { patchPortableLauncher } from "../src/packaging/portable-launcher.ts";

const file = join(
  dirname(createRequire(import.meta.url).resolve("app-builder-lib/package.json")),
  "templates",
  "nsis",
  "portable.nsi",
);
const before = readFileSync(file, "utf8");
const after = patchPortableLauncher(before);
if (after !== before) writeFileSync(file, after);
console.log(
  after === before
    ? "portable launcher: open-copy check already there"
    : "portable launcher: open-copy check added",
);
