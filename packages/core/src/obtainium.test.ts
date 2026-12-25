import { describe, expect, it } from "vitest";
import { type AndroidConfig, DEFAULT_ANDROID_CONFIG } from "./android-config";
import { androidCatalog } from "./catalog";
import {
  hideSecrets,
  obtainiumAccess,
  obtainiumApps,
  obtainiumLink,
  obtainiumProxyHost,
  obtainiumSecrets,
  obtainiumStamp,
  parseRepoLink,
} from "./obtainium";

function config(apps: string[], links: string[] = []): AndroidConfig {
  return {
    ...structuredClone(DEFAULT_ANDROID_CONFIG),
    apps,
    obtainium: { seed: true, links },
  };
}

const list = (apps: string[], links: string[] = [], abis: string[] = ["arm64-v8a"]) =>
  obtainiumApps(config(apps, links), androidCatalog(), abis);

describe("parseRepoLink", () => {
  it("reads a GitHub or GitLab project, however it was pasted", () => {
    const azahar = {
      url: "https://github.com/azahar-emu/azahar",
      author: "azahar-emu",
      name: "azahar",
    };
    expect(parseRepoLink("https://github.com/azahar-emu/azahar")).toEqual(azahar);
    expect(parseRepoLink("  github.com/azahar-emu/azahar/releases/latest ")).toEqual(azahar);
    expect(parseRepoLink("http://www.GitHub.com/azahar-emu/azahar.git")).toEqual(azahar);
    expect(parseRepoLink("https://gitlab.com/pokedaisy/pokedaisy/-/releases")).toEqual({
      url: "https://gitlab.com/pokedaisy/pokedaisy",
      author: "pokedaisy",
      name: "pokedaisy",
    });
  });

  it("refuses anything that is not a project on those two sites", () => {
    for (const text of [
      "",
      "azahar",
      "https://github.com/azahar-emu",
      "https://example.com/owner/project",
      "https://github.com/owner/pro'ject",
      "https://github.com/owner/pro ject",
      "not a link at all",
    ]) {
      expect(parseRepoLink(text), text).toBeNull();
    }
  });
});

describe("obtainiumApps", () => {
  it("lists each chosen GitHub app under its real package, with the file bootible installs", () => {
    expect(list(["obtainium", "watermelonds"])).toEqual([
      {
        id: "dev.imranr.obtainium",
        url: "https://github.com/ImranR98/Obtainium",
        author: "ImranR98",
        name: "Obtainium",
        additionalSettings: JSON.stringify({ apkFilterRegEx: "^app-arm64-v8a-release\\.apk$" }),
      },
      {
        id: "me.magnum.melondualds",
        url: "https://github.com/SapphireRhodonite/WatermelonDS",
        author: "SapphireRhodonite",
        name: "WatermelonDS (DS, dual screen)",
        additionalSettings: JSON.stringify({ apkFilterRegEx: "^WatermelonDS-[\\d.]+\\.apk$" }),
      },
    ]);
  });

  it("names the device's own processor type in the file filter", () => {
    const [obtainium] = list(["obtainium"], [], ["armeabi-v7a", "armeabi"]);
    expect(obtainium?.additionalSettings).toContain("app-armeabi-v7a-release");
  });

  it("follows pre-releases for a project that ships its betas that way", () => {
    const [cocoon] = list(["cocoon"]);
    expect(JSON.parse(cocoon?.additionalSettings ?? "{}")).toMatchObject({
      includePrereleases: true,
    });
  });

  it("follows PokeDaisy on GitLab, where its releases are", () => {
    expect(list(["pokedaisy"])).toEqual([
      {
        id: "com.pokedaisy.app",
        url: "https://gitlab.com/pokedaisy/pokedaisy",
        author: "pokedaisy",
        name: "PokeDaisy (Pokemon, dual screen)",
      },
    ]);
  });

  it("follows Eden on its own site, telling Obtainium what kind of site it is", () => {
    expect(list(["eden"])).toEqual([
      {
        id: "dev.eden.eden_emulator",
        url: "https://git.eden-emu.dev/eden-emu/eden",
        author: "eden-emu",
        name: "Eden (Switch)",
        additionalSettings: JSON.stringify({ apkFilterRegEx: "standard\\.apk$" }),
        overrideSource: "Codeberg",
      },
    ]);
  });

  it("follows Banana Native's previews on Eden's site", () => {
    expect(list(["banana-native"])).toEqual([
      {
        id: "dev.bananative.app",
        url: "https://git.eden-emu.dev/Wick3dPhant0m/BananaNative",
        author: "Wick3dPhant0m",
        name: "Banana Native (Switch games without emulation)",
        additionalSettings: JSON.stringify({
          includePrereleases: true,
          apkFilterRegEx: "^banana-native-[\\w.-]+\\.apk$",
        }),
        overrideSource: "Codeberg",
      },
    ]);
  });

  it("follows RPCSX and Azahar RF on GitHub", () => {
    expect(list(["rpcsx", "azahar-rf"]).map((a) => [a.id, a.url])).toEqual([
      ["net.rpcsx", "https://github.com/RPCSX/rpcsx-ui-android"],
      ["io.github.rfandango.azahar", "https://github.com/rfandango/azahar-rf"],
    ]);
  });

  it("takes a site that is not GitHub or GitLab only from the catalog, never from a pasted link", () => {
    expect(list([], ["https://git.eden-emu.dev/eden-emu/eden"])).toEqual([]);
  });

  it("leaves out apps from the Play Store, F-Droid or a maker's own page", () => {
    expect(list(["chrome", "retroarch", "firefox"])).toEqual([]);
  });

  it("adds the person's own links after the apps, once each", () => {
    const apps = list(
      ["obtainium"],
      [
        "https://github.com/owner/One",
        "github.com/imranr98/obtainium",
        "https://gitlab.com/group/two",
        "nonsense",
      ],
    );
    expect(apps.map((a) => a.url)).toEqual([
      "https://github.com/ImranR98/Obtainium",
      "https://github.com/owner/One",
      "https://gitlab.com/group/two",
    ]);
    expect(apps[1]).toEqual({
      id: "owner.one",
      url: "https://github.com/owner/One",
      author: "owner",
      name: "One",
    });
  });
});

describe("obtainiumLink", () => {
  it("carries the list where Obtainium reads it, safe inside single quotes", () => {
    const apps = [{ id: "a.b", url: "https://github.com/o/p", author: "o", name: "It's (new)" }];
    const link = obtainiumLink(apps);
    expect(link.startsWith("obtainium://apps/")).toBe(true);
    expect(link).not.toMatch(/['" ]/);
    expect(JSON.parse(decodeURIComponent(link.slice("obtainium://apps/".length)))).toEqual(apps);
  });
});

describe("obtainiumStamp", () => {
  it("is the same for the same list and changes with it", () => {
    const one = list(["obtainium", "watermelonds"]);
    expect(obtainiumStamp(one)).toBe(obtainiumStamp(list(["obtainium", "watermelonds"])));
    expect(obtainiumStamp(one)).toMatch(/^2-[0-9a-f]{8}$/);
    expect(obtainiumStamp(list(["obtainium", "watermelonds"], ["github.com/o/p"]))).not.toBe(
      obtainiumStamp(one),
    );
  });
});

describe("Obtainium's tokens and proxy", () => {
  const withAccess = (access: Partial<AndroidConfig["obtainium"]>) =>
    obtainiumApps(
      {
        ...config(["obtainium", "watermelonds", "pokedaisy", "eden"], ["github.com/o/p"]),
        obtainium: { seed: true, links: ["github.com/o/p"], ...access },
      },
      androidCatalog(),
      ["arm64-v8a"],
    );
  const settings = (apps: ReturnType<typeof withAccess>, host: string) =>
    apps
      .filter((app) => new URL(app.url).host === host)
      .map((app) => JSON.parse(app.additionalSettings ?? "{}"));

  it("gives each app the token for its own site and no other", () => {
    const apps = withAccess({ githubToken: "ghp_example", gitlabToken: "glpat-example" });
    const github = settings(apps, "github.com");
    expect(github.length).toBeGreaterThan(1);
    for (const one of github) {
      expect(one["github-creds"]).toBe("ghp_example");
      expect(one["gitlab-creds"]).toBeUndefined();
    }
    // A catalog app keeps how it is followed; a pasted link gains only the token.
    expect(github.some((one) => typeof one.apkFilterRegEx === "string")).toBe(true);
    expect(github.at(-1)).toEqual({ "github-creds": "ghp_example" });
    expect(settings(apps, "gitlab.com")).toEqual([{ "gitlab-creds": "glpat-example" }]);
    // Eden is on its makers' own site: neither token is for it.
    const eden = JSON.stringify(settings(apps, "git.eden-emu.dev"));
    expect(eden).not.toContain("example");
  });

  it("sends GitHub apps through a proxy when one is named", () => {
    const apps = withAccess({ githubProxy: "gh-proxy.com" });
    for (const one of settings(apps, "github.com")) expect(one.GHReqPrefix).toBe("gh-proxy.com");
    expect(JSON.stringify(settings(apps, "gitlab.com"))).not.toContain("gh-proxy.com");
  });

  it("leaves the list as it was when there is nothing to add", () => {
    expect(withAccess({})).toEqual(withAccess({ githubToken: "  ", githubProxy: "not a host" }));
    expect(JSON.stringify(withAccess({}))).not.toMatch(/creds|GHReqPrefix/);
  });

  it("changes the mark, so a list already given is given again with its token", () => {
    expect(obtainiumStamp(withAccess({ githubToken: "ghp_example" }))).not.toBe(
      obtainiumStamp(withAccess({})),
    );
  });

  it("keeps only what can be a token or a proxy", () => {
    expect(
      obtainiumAccess({
        githubToken: " ghp_example ",
        gitlabToken: "two words",
        githubProxy: "HTTPS://GH-Proxy.com/",
      }),
    ).toEqual({ githubToken: "ghp_example", githubProxy: "gh-proxy.com" });
    expect(obtainiumAccess(undefined)).toEqual({});
    expect(obtainiumProxyHost("proxy.example:8443")).toBe("proxy.example:8443");
    expect(obtainiumProxyHost("gh-proxy.com/path")).toBe("");
    expect(obtainiumProxyHost(7)).toBe("");
  });

  it("takes a token out of text, as typed and as the link writes it", () => {
    const secrets = obtainiumSecrets({ githubToken: "ghp+ex/ample", gitlabToken: "glpat-example" });
    expect(secrets).toEqual(["ghp+ex/ample", "glpat-example"]);
    const link = obtainiumLink(withAccess({ githubToken: "ghp+ex/ample" }));
    expect(link).toContain("ghp%2Bex%2Fample");
    const shown = hideSecrets(`am start -d '${link}' failed for ghp+ex/ample`, secrets);
    expect(shown).not.toMatch(/ghp|ample/);
    expect(shown).toContain("(hidden)");
    expect(hideSecrets("nothing to hide", [])).toBe("nothing to hide");
  });
});
