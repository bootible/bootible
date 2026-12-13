// electron-builder settings for the Windows update test in CI
// (.github/workflows/windows-journeys.yml, job windows-update), and nowhere else.
//
// They are packages/app/electron-builder.yml with four things changed, so the test
// can build two versions of the installer, sign them, and update one to the other
// on the runner:
//   - the version, so there is an A and a B;
//   - where updates are looked for: a feed on the runner (127.0.0.1), through
//     electron-updater's generic provider, instead of bootible's GitHub releases;
//   - the publisher name the app requires of an update: the job's own test
//     certificate, instead of the Certum certificate;
//   - the sign hook: test/update/sign.cjs, with that test certificate, instead of
//     build/sign.cjs.
//
// Nothing in the app reads these at run time. They are written into the test
// installers' app-update.yml when the job builds them, and a normal build never
// loads this file: `npm run dist` and the release workflow read
// electron-builder.yml. To keep it that way, this file refuses to load unless
// BOOTIBLE_CI_UPDATE_TEST=1, which only that job sets.
"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parse } = require("yaml");

const app = join(__dirname, "../../packages/app");

/** The settings for one test build, from the job's environment. */
function testBuildConfig(env) {
  if (env.BOOTIBLE_CI_UPDATE_TEST !== "1") {
    throw new Error(
      "test/update/builder.cjs is for the Windows update test in CI only. Build with electron-builder.yml.",
    );
  }
  const need = (name) => {
    const value = env[name];
    if (!value) throw new Error(`test/update/builder.cjs: ${name} is not set.`);
    return value;
  };
  const feed = new URL(need("BOOTIBLE_CI_FEED"));
  // The feed is on the runner itself: a test build never looks anywhere else.
  if (feed.protocol !== "http:" || feed.hostname !== "127.0.0.1") {
    throw new Error(`test/update/builder.cjs: the feed must be on 127.0.0.1, not ${feed.href}.`);
  }
  const real = parse(readFileSync(join(app, "electron-builder.yml"), "utf8"));
  return {
    ...real,
    extraMetadata: { version: need("BOOTIBLE_CI_VERSION") },
    directories: { ...real.directories, output: need("BOOTIBLE_CI_OUT") },
    publish: { provider: "generic", url: feed.href },
    win: {
      ...real.win,
      signtoolOptions: {
        ...real.win.signtoolOptions,
        sign: join(__dirname, "sign.cjs"),
        publisherName: need("BOOTIBLE_CI_PUBLISHER"),
      },
    },
  };
}

module.exports = () => testBuildConfig(process.env);
module.exports.testBuildConfig = testBuildConfig;
