// Refreshes the Decky plugin list the page on bootible.dev shows.
//
// The Decky store does not answer requests made by a web page (it sends no
// CORS header), so the page cannot read it live the way the desktop app does.
// It ships this saved copy instead. The script a visitor downloads still looks
// each plugin up in the live store on the Deck, so a stale copy only means a
// brand-new plugin is missing from the picker.
//
//   npm run refresh:decky -w @bootible/app
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchDeckyPlugins } from "../../core/src/deck-apps";

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "../src/renderer/src/web/decky-plugins.json",
);

// No pictures: the page loads images from its own address only.
const plugins = (await fetchDeckyPlugins()).map(({ imageUrl: _imageUrl, ...plugin }) => plugin);
if (plugins.length === 0) throw new Error("The Decky store returned no plugins; nothing written.");
writeFileSync(out, `${JSON.stringify(plugins, null, 1)}\n`);
console.log(`${plugins.length} plugins written to ${out}`);
