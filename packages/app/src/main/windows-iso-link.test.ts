import { describe, expect, it } from "vitest";
import { explain } from "./errors";
import {
  currentFidoData,
  editionIds,
  FIDO_FALLBACK,
  type FidoData,
  type IsoChoice,
  parseFido,
  windowsIsoLink,
} from "./windows-iso-link";

/** The parts of Fido.ps1 the link reads, in Fido's own layout. */
const FIDO = `
$OrgId = "org123"
$ProfileId = "prof456"
$InstanceId = "inst-789"
#region Data
$WindowsVersions = @(
\t@(
\t\t@("Windows 11", "windows11"),
\t\t@(
\t\t\t"27H1 (Build 27000.1 - 2027.04)",
\t\t\t# Each release has an ID per architecture.
\t\t\t@("Windows 11 Home/Pro/Edu", @(4001, 4002)),
\t\t\t@("Windows 11 Home China ", @(4003, 4004))
\t\t),
\t\t@(
\t\t\t"26H2 (Build 26300.9457 - 2026.09)",
\t\t\t@("Windows 11 Home/Pro/Edu", @(3813, 3816))
\t\t)
\t),
\t@(
\t\t@("Windows 10", "Windows10ISO"),
\t\t@(
\t\t\t"22H2 v1 (Build 19045.2965 - 2023.05)",
\t\t\t@("Windows 10 Home/Pro/Edu", 2618)
\t\t)
\t)
)
`;

const choice: IsoChoice = {
  rel: "Latest",
  ed: "Home/Pro",
  lang: "English (United Kingdom)",
  arch: "x64",
};

describe("parseFido and editionIds", () => {
  it("reads the service's constants and the Windows 11 releases, newest first", () => {
    const data = parseFido(FIDO);
    expect(data).toMatchObject({ orgId: "org123", profileId: "prof456", instanceId: "inst-789" });
    expect(data?.releases.map((r) => r.name)).toEqual([
      "27H1 (Build 27000.1 - 2027.04)",
      "26H2 (Build 26300.9457 - 2026.09)",
    ]);
    expect(data?.releases[0]?.editions).toEqual([
      { name: "Windows 11 Home/Pro/Edu", ids: [4001, 4002] },
      { name: "Windows 11 Home China", ids: [4003, 4004] },
    ]);
  });

  it("gives up on text that isn't Fido", () => {
    expect(parseFido("<html>rate limited</html>")).toBeNull();
  });

  it("picks the newest release for Latest, and a release by its start otherwise", () => {
    const data = parseFido(FIDO) as FidoData;
    expect(editionIds(data, choice)).toEqual([4001, 4002]);
    expect(editionIds(data, { ...choice, rel: "26H2" })).toEqual([3813, 3816]);
    expect(() => editionIds(data, { ...choice, rel: "21H1" })).toThrow(/no release/);
  });

  it("falls back to its own values when Fido can't be fetched or read", async () => {
    expect(await currentFidoData(async () => "not fido")).toBe(FIDO_FALLBACK);
    expect(
      await currentFidoData(async () => {
        throw new Error("offline");
      }),
    ).toBe(FIDO_FALLBACK);
    expect((await currentFidoData(async () => FIDO)).orgId).toBe("org123");
  });
});

/** Microsoft's service, answering as it does for a working request. */
function service(over: { skus?: unknown; links?: unknown } = {}) {
  const asked: Array<{ url: string; referer?: string }> = [];
  const fetch = async (url: string, init?: RequestInit) => {
    asked.push({ url, referer: (init?.headers as Record<string, string> | undefined)?.Referer });
    const reply = (body: unknown) => new Response(JSON.stringify(body));
    if (url.includes("mdt.js")) return new Response('x?w=ABC123&y rticks="+1234"');
    if (url.includes("getskuinformationbyproductedition")) {
      const edition = /productEditionId=(\d+)/.exec(url)?.[1];
      return reply(
        over.skus ?? {
          Skus: [
            { Id: `${edition}-gb`, Language: "English (United Kingdom)" },
            { Id: `${edition}-us`, Language: "English" },
          ],
        },
      );
    }
    if (url.includes("GetProductDownloadLinksBySku")) {
      const sku = /SKU=([^&]+)/.exec(url)?.[1];
      return reply(
        over.links ?? {
          ProductDownloadOptions:
            sku === "4001-gb"
              ? [{ DownloadType: 1, Uri: "https://software.download.example/Win11_x64_en-gb.iso" }]
              : [{ DownloadType: 2, Uri: "https://software.download.example/Win11_arm64.iso" }],
        },
      );
    }
    return new Response("");
  };
  let n = 0;
  const deps = {
    fetch,
    sleep: async () => {},
    now: () => 1_700_000_000_000,
    newSessionId: () => `session-${++n}`,
  };
  return { asked, deps };
}

describe("windowsIsoLink", () => {
  const data = parseFido(FIDO) as FidoData;

  it("passes the session checks, then returns the link for the language and architecture", async () => {
    const s = service();
    const url = await windowsIsoLink(choice, data, s.deps);
    expect(url).toBe("https://software.download.example/Win11_x64_en-gb.iso");
    expect(s.asked[0]?.url).toBe(
      "https://vlscppe.microsoft.com/tags?org_id=org123&session_id=session-1",
    );
    expect(s.asked.some((a) => a.url.includes("w=ABC123") && a.url.includes("rticks=1234"))).toBe(
      true,
    );
    const links = s.asked.filter((a) => a.url.includes("GetProductDownloadLinksBySku"));
    expect(links[0]?.referer).toBe("https://www.microsoft.com/software-download/windows11");
    // English (United Kingdom) is matched whole, so plain English isn't asked for.
    expect(links.every((a) => a.url.includes("-gb"))).toBe(true);
  });

  it("explains a refusal the way the app's error table expects", async () => {
    const s = service({
      links: { Errors: [{ Type: 9, Value: "Sentinel marked this request as rejected." }] },
    });
    const error = await windowsIsoLink(choice, data, s.deps).catch((e: Error) => e);
    expect((error as Error).message).toMatch(
      /^Couldn't get a download link from Microsoft: .*715-123130/,
    );
    expect(explain("usb-write", (error as Error).message).message).toMatch(
      /Microsoft refused to give bootible a download link/,
    );
  });

  it("says so when the language has no download", async () => {
    const s = service({ skus: { Skus: [{ Id: "1", Language: "French" }] } });
    await expect(windowsIsoLink(choice, data, s.deps)).rejects.toThrow(
      "Couldn't get a download link from Microsoft: No English (United Kingdom) download for this edition",
    );
  });

  it("tries the language list three times before giving up", async () => {
    const s = service({ skus: { Errors: [{ Value: "Try again later." }] } });
    await expect(windowsIsoLink(choice, data, s.deps)).rejects.toThrow(
      "Couldn't get a download link from Microsoft: Try again later",
    );
    expect(s.asked.filter((a) => a.url.includes("getsku")).length).toBe(3);
  });
});
