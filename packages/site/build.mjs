// Builds the device check page into cloudflare/check/, which Pages serves as is
// (the Pages project has no build command, so the output is committed). The
// output must be the same on every machine and every run: CI rebuilds it and
// fails on any difference. So: no timestamps, no absolute paths, no source map,
// files in a fixed order and LF line endings.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { parse } from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const out = path.join(root, "cloudflare", "check");
const require = createRequire(import.meta.url);

const FONTS = [
  "@fontsource/archivo/files/archivo-latin-400-normal.woff2",
  "@fontsource/archivo/files/archivo-latin-600-normal.woff2",
  "@fontsource/archivo/files/archivo-latin-800-normal.woff2",
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2",
];

/** { id, name, adb_detect } for every registry device bootible can recognise over adb. */
async function registry() {
  const dir = path.join(root, "registry", "devices");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".yml")).sort();
  const devices = [];
  for (const file of files) {
    const entry = parse(await readFile(path.join(dir, file), "utf8"));
    if (entry?.adb_detect) {
      devices.push({ id: entry.id, name: entry.name, adb_detect: entry.adb_detect });
    }
  }
  return devices;
}

async function copyText(name) {
  const text = await readFile(path.join(here, "src", name), "utf8");
  await writeFile(path.join(out, name), text.replace(/\r\n/g, "\n"));
}

await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, "fonts"), { recursive: true });

await build({
  absWorkingDir: here,
  entryPoints: ["src/main.ts"],
  outfile: path.join(out, "check.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  charset: "utf8",
  logLevel: "warning",
  define: { __REGISTRY__: JSON.stringify(await registry()) },
});

await copyText("index.html");
await copyText("check.css");
await copyText("mark.svg");
for (const font of FONTS) {
  const file = require.resolve(font);
  await copyFile(file, path.join(out, "fonts", path.basename(file)));
}
