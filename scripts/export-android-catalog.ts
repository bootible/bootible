/**
 * Write the Android catalog and device facts for the native Android app
 * (android/app/src/main/assets/catalog.json) from @bootible/core, and the
 * Obtainium hand-overs and saved profiles its tests must read the same way
 * (android/app/src/test/fixtures).
 *
 *   npm run export:android
 *
 * CI runs it before Gradle; packages/core/src/android-export.test.ts fails when
 * the committed file is stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  ANDROID_EXPORT_PATH,
  androidExportText,
  OBTAINIUM_FIXTURE_PATH,
  obtainiumFixtureText,
  PROFILES_FIXTURE_PATH,
  profilesFixtureText,
} from "../packages/core/src/android-export";
import { loadRegistry } from "../packages/core/src/registry";

const root = fileURLToPath(new URL("../", import.meta.url));
const schema = JSON.parse(readFileSync(`${root}schemas/device.schema.json`, "utf8"));
const out = `${root}${ANDROID_EXPORT_PATH}`;
writeFileSync(out, androidExportText(loadRegistry(`${root}registry/devices`, schema)));
console.log(`Wrote ${ANDROID_EXPORT_PATH}`);
writeFileSync(`${root}${OBTAINIUM_FIXTURE_PATH}`, obtainiumFixtureText());
console.log(`Wrote ${OBTAINIUM_FIXTURE_PATH}`);
writeFileSync(`${root}${PROFILES_FIXTURE_PATH}`, profilesFixtureText());
console.log(`Wrote ${PROFILES_FIXTURE_PATH}`);
