// Find Valve's newest Steam Deck repair image: the same one the app writes for
// a full reimage, chosen by the same code in @bootible/core.
//   tsx test/matrix/bake/steamos/resolve.mts
// Prints the image as JSON and, in GitHub Actions, writes `name` and `url` to
// $GITHUB_OUTPUT.
import { appendFileSync } from "node:fs";
import { DECK_IMAGE_INDEX, resolveDeckImage } from "@bootible/core";

const res = await fetch(DECK_IMAGE_INDEX);
if (!res.ok) throw new Error(`${DECK_IMAGE_INDEX} answered ${res.status}`);
const image = resolveDeckImage(await res.text());
if (!image) throw new Error(`no steamdeck-*.img.zip in ${DECK_IMAGE_INDEX}`);

console.log(JSON.stringify(image));
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `name=${image.name}\nurl=${image.url}\n`);
}
