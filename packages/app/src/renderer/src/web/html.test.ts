import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WEB_CSP, webHtml } from "./html";

const appHtml = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../index.html"),
  "utf8",
);

describe("webHtml", () => {
  const html = webHtml(appHtml, { csp: true });

  it("keeps the wizard and drops everything only the desktop app has", () => {
    const views = [...html.matchAll(/<main class="[^"]*" data-view="([a-z]+)"/g)].map((m) => m[1]);
    expect(views).toEqual([
      "platform",
      "saved",
      "code",
      "devices",
      "home",
      "configure",
      "apps",
      "access",
      "media",
      "done",
    ]);
    for (const gone of [
      "Sign in",
      'type="password"',
      "passphrase",
      "account-menu",
      "account-space",
      "signout-dialog",
      "boot-wait",
      "Verify existing device",
      "Open files",
      "Find my device",
    ]) {
      expect(html, gone).not.toContain(gone);
    }
  });

  it("opens on the platform picker and loads the web entry", () => {
    expect(html).toContain('<body data-view="platform" class="web">');
    expect(html).toContain('src="./src/web/main.ts"');
    expect(html).not.toContain('src="./src/main.ts"');
    expect(html).toContain("Android handhelds are set up from the bootible desktop app");
  });

  it("has the saved-profile view and the button to it; the desktop app has neither", () => {
    expect(html).toContain('data-view="saved"');
    expect(html).toMatch(/<button class="btn-ghost[^"]*" type="button" data-go="saved">/);
    expect(html).toContain("Use a saved profile");
    const platform =
      html.match(/<main class="[^"]*" data-view="platform"[\s\S]*?<\/main>/)?.[0] ?? "";
    expect(platform).toContain('data-go="saved"');
    expect(appHtml).not.toContain('data-view="saved"');
    expect(appHtml).not.toContain('data-go="saved"');
    expect(appHtml).not.toContain("Use a saved profile");
  });

  it("has the code pad view and the button to it; the desktop app has neither", () => {
    expect(html).toContain('data-view="code"');
    const platform =
      html.match(/<main class="[^"]*" data-view="platform"[\s\S]*?<\/main>/)?.[0] ?? "";
    expect(platform).toMatch(
      /<button class="btn-ghost[^"]*" type="button" data-go="code">Enter a code<\/button>/,
    );
    expect(appHtml).not.toContain('data-view="code"');
    expect(appHtml).not.toContain('data-go="code"');
  });

  it("refuses markup with no platform screen to add the saved-profile view after", () => {
    const changed = appHtml.replace('data-view="platform"', 'data-view="pick"');
    expect(() => webHtml(changed, { csp: true })).toThrow(/platform/);
  });

  it("allows only its own files and the two public lists", () => {
    expect(html).toContain(`content="${WEB_CSP}"`);
    expect(WEB_CSP).toContain("default-src 'none'");
    expect(WEB_CSP).not.toContain("unsafe");
    expect(WEB_CSP).toContain(
      "connect-src 'self' https://api.github.com https://api.bootible.dev https://api.staging.bootible.dev",
    );
    expect(webHtml(appHtml, { csp: false })).not.toContain("Content-Security-Policy");
  });

  it("refuses markup it no longer recognises", () => {
    const changed = appHtml.replace(
      'data-view="welcome" data-title',
      'data-view="hello" data-title',
    );
    expect(() => webHtml(changed, { csp: true })).toThrow(/welcome/);
  });
});
