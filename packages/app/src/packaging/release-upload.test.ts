import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Plan {
  files: string[];
  problems: string[];
  installer: string | null;
}
interface ReleaseUpload {
  SUBJECT: string;
  WINDOWS_INFO: string;
  LINUX_INFO: string;
  MAC_INFO: string;
  sha512(file: string): Promise<string>;
  planUpload(dist: string, tag: string): Promise<Plan>;
  signedByBootible(signature: { status: string; subject: string }): boolean;
  readSignature(file: string): { status: string; subject: string };
}

const script = join(__dirname, "../../scripts/release-upload.mjs");
const load = () => import(script) as Promise<ReleaseUpload>;

const sum = (text: string) => createHash("sha512").update(text).digest("base64");

/** A dist folder holding what a Windows build writes (and Linux, Android and Mac, when asked). */
function dist(opts: {
  version?: string;
  tamper?: boolean;
  blockmap?: boolean;
  linux?: boolean;
  android?: boolean;
  mac?: "ok" | "tamper" | "no-zip";
}) {
  const dir = mkdtempSync(join(tmpdir(), "bootible-release-"));
  const version = opts.version ?? "2.0.0-alpha.2";
  const exe = `bootible-setup-${version}.exe`;
  writeFileSync(join(dir, exe), "installer");
  if (opts.blockmap !== false) writeFileSync(join(dir, `${exe}.blockmap`), "blockmap");
  const exeSum = sum(opts.tamper ? "something else" : "installer");
  // latest.yml for every version, as electron-builder writes it for GitHub.
  writeFileSync(
    join(dir, "latest.yml"),
    `version: ${version}\nfiles:\n  - url: ${exe}\n    sha512: ${exeSum}\n    size: 9\npath: ${exe}\nsha512: ${exeSum}\n`,
  );
  if (opts.linux) {
    writeFileSync(join(dir, "bootible-x86_64.AppImage"), "appimage");
    writeFileSync(
      join(dir, "latest-linux.yml"),
      `version: ${version}\nfiles:\n  - url: bootible-x86_64.AppImage\n    sha512: ${sum("appimage")}\npath: bootible-x86_64.AppImage\nsha512: ${sum("appimage")}\n`,
    );
  }
  if (opts.android) writeFileSync(join(dir, "bootible-android.apk"), "apk");
  if (opts.mac) {
    // As electron-builder writes it: one file listing a dmg and a zip per architecture.
    const first = "bootible-arm64.dmg";
    const names = [first, "bootible-x64.dmg"];
    if (opts.mac !== "no-zip") names.push("bootible-arm64.zip", "bootible-x64.zip");
    const entries = names.map((name) => {
      writeFileSync(join(dir, name), name);
      writeFileSync(join(dir, `${name}.blockmap`), "blockmap");
      const listed = opts.mac === "tamper" && name.endsWith("x64.zip") ? "other" : name;
      return `  - url: ${name}\n    sha512: ${sum(listed)}\n    size: 9\n`;
    });
    writeFileSync(
      join(dir, "latest-mac.yml"),
      `version: ${version}\nfiles:\n${entries.join("")}path: ${first}\nsha512: ${sum(first)}\n`,
    );
  }
  return { dir, exe };
}

describe("release-upload planUpload", () => {
  it("looks for latest.yml, latest-linux.yml and latest-mac.yml, as electron-builder names them for GitHub", async () => {
    const { WINDOWS_INFO, LINUX_INFO, MAC_INFO } = await load();
    expect(WINDOWS_INFO).toBe("latest.yml");
    expect(LINUX_INFO).toBe("latest-linux.yml");
    expect(MAC_INFO).toBe("latest-mac.yml");
  });

  it("uploads the installer, its blockmap and latest.yml for an alpha", async () => {
    const { planUpload } = await load();
    const { dir, exe } = dist({});
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems).toEqual([]);
    expect(plan.installer).toBe(join(dir, exe));
    expect(plan.files).toEqual([
      join(dir, "latest.yml"),
      join(dir, exe),
      join(dir, `${exe}.blockmap`),
    ]);
  });

  it("uses the same update files for a release with no pre-release part", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ version: "2.0.0", linux: true });
    const plan = await planUpload(dir, "v2.0.0");
    expect(plan.problems).toEqual([]);
    expect(plan.files).toContain(join(dir, "latest.yml"));
    expect(plan.files).toContain(join(dir, "latest-linux.yml"));
  });

  it("adds the AppImage and latest-linux.yml when they are there", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ linux: true });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems).toEqual([]);
    expect(plan.files).toContain(join(dir, "latest-linux.yml"));
    expect(plan.files).toContain(join(dir, "bootible-x86_64.AppImage"));
  });

  it("adds the Android app when it is there", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ android: true });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems).toEqual([]);
    expect(plan.files).toContain(join(dir, "bootible-android.apk"));
  });

  it("adds every Mac build, its blockmap and latest-mac.yml when they are there", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ mac: "ok" });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems).toEqual([]);
    expect(plan.files).toContain(join(dir, "latest-mac.yml"));
    for (const name of [
      "bootible-arm64.dmg",
      "bootible-x64.dmg",
      "bootible-arm64.zip",
      "bootible-x64.zip",
    ]) {
      expect(plan.files).toContain(join(dir, name));
      expect(plan.files).toContain(join(dir, `${name}.blockmap`));
    }
  });

  it("refuses a Mac build that changed after latest-mac.yml was written", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ mac: "tamper" });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems.join(" ")).toMatch(/latest-mac\.yml does not match bootible-x64\.zip/);
  });

  it("refuses Mac builds with no zip, which the Mac app updates from", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ mac: "no-zip" });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems.join(" ")).toMatch(/lists no zip/);
  });

  it("refuses when the update file's sha512 is not the installer's", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ tamper: true });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems.join(" ")).toMatch(/latest\.yml does not match/);
  });

  it("refuses a build of another version", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ version: "2.0.0-alpha.1" });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems.join(" ")).toMatch(/for version 2\.0\.0-alpha\.1, not 2\.0\.0-alpha\.2/);
  });

  it("refuses without the blockmap", async () => {
    const { planUpload } = await load();
    const { dir } = dist({ blockmap: false });
    const plan = await planUpload(dir, "v2.0.0-alpha.2");
    expect(plan.problems.join(" ")).toMatch(/blockmap is missing/);
  });

  it("refuses a folder with no build in it", async () => {
    const { planUpload } = await load();
    const plan = await planUpload(mkdtempSync(join(tmpdir(), "bootible-empty-")), "v2.0.0");
    expect(plan.problems.join(" ")).toMatch(/no latest\.yml/);
    expect(plan.files).toEqual([]);
  });
});

describe("release-upload signedByBootible", () => {
  it("accepts a valid signature by bootible's certificate", async () => {
    const { signedByBootible, SUBJECT } = await load();
    expect(SUBJECT).toBe("CN=Open Source Developer Gavin McFall");
    expect(
      signedByBootible({ status: "Valid", subject: `${SUBJECT}, O=Open Source Developer, C=NZ` }),
    ).toBe(true);
  });

  it.each([
    ["unsigned", { status: "NotSigned", subject: "" }],
    [
      "signed by someone else",
      { status: "Valid", subject: "CN=OpenJS Foundation, O=OpenJS Foundation" },
    ],
    [
      "a look-alike name",
      { status: "Valid", subject: "CN=Open Source Developer Gavin McFall Jr, O=X" },
    ],
    [
      "signed, but not valid",
      { status: "HashMismatch", subject: "CN=Open Source Developer Gavin McFall, C=NZ" },
    ],
  ])("refuses an installer that is %s", async (_name, signature) => {
    const { signedByBootible } = await load();
    expect(signedByBootible(signature)).toBe(false);
  });
});

describe.runIf(process.platform === "win32")("release-upload readSignature", () => {
  it("reads an unsigned file as not bootible's", async () => {
    const { readSignature, signedByBootible } = await load();
    const { dir, exe } = dist({});
    const signature = readSignature(join(dir, exe));
    expect(signature.status).not.toBe("Valid");
    expect(signedByBootible(signature)).toBe(false);
  }, 30_000);

  it("reads a file signed by someone else as not bootible's", async () => {
    const { readSignature, signedByBootible } = await load();
    const signature = readSignature(process.execPath);
    expect(signature.status).toBe("Valid");
    expect(signedByBootible(signature)).toBe(false);
  }, 30_000);
});
