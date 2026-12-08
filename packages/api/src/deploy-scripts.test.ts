import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The API and the device check endpoint are two Workers built from this package.
// A staging deploy once shipped only the API, and the device check page was
// refused by the stale endpoint. One command must ship both.

const scripts = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    scripts: Record<string, string>;
  }
).scripts;

describe("the deploy commands", () => {
  it.each([
    "staging",
    "production",
  ])("deploy:%s deploys the API and the device check endpoint", (env) => {
    expect(scripts[`deploy:${env}`]).toBe(
      `npm run deploy:api:${env} && npm run deploy:sightings:${env}`,
    );
    expect(scripts[`deploy:api:${env}`]).toBe(`wrangler deploy --env ${env}`);
    expect(scripts[`deploy:sightings:${env}`]).toBe(
      `wrangler deploy -c wrangler.sightings.jsonc --env ${env}`,
    );
  });
});
