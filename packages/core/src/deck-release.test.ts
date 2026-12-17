import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateDeckProvision } from "./deck-provision";
import { generateDeckVerify } from "./deck-verify";

function bashPath(): string | null {
  for (const cmd of ["bash", "C:/Program Files/Git/bin/bash.exe"]) {
    try {
      execFileSync(cmd, ["-c", "exit 0"], { stdio: "ignore" });
      return cmd;
    } catch {}
  }
  return null;
}
const BASH = bashPath();

describe("Deck apps that aren't on Flathub", () => {
  it("leaves the script alone when none is chosen", () => {
    const s = generateDeckProvision({ flatpakApps: ["flatseal"] });
    expect(s).not.toContain("gh_release_file");
    expect(s).not.toContain("--app=");
  });

  it("never sends a release app or a web app to Flathub", () => {
    const s = generateDeckProvision({
      flatpakApps: ["flatseal", "quiver", "decompbuddy", "recomplauncher", "luna"],
    });
    expect(s).toContain('say "Installing 1 Flatpak app(s)"');
    expect(s).not.toMatch(/flathub (undefined|com\.quiverlauncher|com\.tanookistudios)/);
  });

  it("opens Luna in a Chrome window that can see the controller", () => {
    const s = generateDeckProvision({ flatpakApps: ["luna"] });
    expect(s).toContain("flathub com.google.Chrome");
    expect(s).toContain("--filesystem=/run/udev:ro com.google.Chrome");
    expect(s).toContain("Exec=flatpak run com.google.Chrome --app=https://luna.amazon.com/");
  });

  it("checks each one where it was put", () => {
    const s = generateDeckVerify({ flatpakApps: ["quiver", "recomplauncher", "luna"] });
    expect(s).toContain("fp 'com.quiverlauncher.QuiverLauncher'");
    expect(s).toContain("'RecompLauncher.AppImage'");
    expect(s).toContain("bootible-luna.desktop");
  });
});

describe.skipIf(!BASH)("Deck release installs (executed under bash)", () => {
  /** Run the app blocks with stand-ins for curl and flatpak. `files`: what each
   *  project's newest release holds. */
  function run(
    apps: string[],
    opts: { files: Record<string, string[]>; download?: boolean; flatpak?: string },
  ) {
    const home = mkdtempSync(join(tmpdir(), "bootible-rel-"));
    const bin = join(home, "bin");
    const trace = join(home, "trace").replace(/\\/g, "/");
    mkdirSync(bin);
    mkdirSync(join(home, ".cache"));
    writeFileSync(trace, "");
    const tool = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${trace}"\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    const pages = Object.entries(opts.files)
      .map(
        ([
          repo,
          names,
        ]) => `  *"/${repo}/releases/latest"*) printf 'https://github.com/${repo}/releases/tag/v1' ;;
  *"/${repo}/releases.atom"*) echo '<link href="https://github.com/${repo}/releases/tag/v1"/>' ;;
  *"/${repo}/releases/expanded_assets/v1"*) echo '${names.map((n) => `<a href="/${repo}/releases/download/v1/${n}">`).join("")}' ;;`,
      )
      .join("\n");
    tool(
      "curl",
      `case "$*" in
${pages}
  *"/releases/download/"*) ${opts.download === false ? "exit 22" : `while [ "$1" != -o ]; do shift; done; echo data > "$2"`} ;;
  *) exit 22 ;;
esac`,
    );
    tool("flatpak", opts.flatpak ?? "exit 0");
    const script = generateDeckProvision({ flatpakApps: apps });
    const from = script.indexOf("gh_latest() {");
    const to = script.indexOf('WARN_COUNT="');
    const file = join(home, "block.sh");
    writeFileSync(
      file,
      `set -euo pipefail
say() { echo "SAY $1"; }; ok() { echo "OK $1"; }; warn() { echo "WARN $1"; }
${script.slice(from, to).split("\n\n")[0]}
echo REACHED-THE-END`,
    );
    const r = spawnSync(BASH as string, [file], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` },
    });
    return { out: r.stdout + r.stderr, ran: readFileSync(trace, "utf8"), home };
  }

  const QUIVER = "QuiverLauncher/quiver-launcher";
  const RECOMP = "elripalda/RecompLauncher";

  it("installs a Flatpak bundle from the newest release, without GitHub's API", () => {
    const { out, ran } = run(["quiver"], {
      files: {
        [QUIVER]: [
          "QuiverLauncher_4.3.0_x86_64.flatpak.sig",
          "QuiverLauncher_4.3.0_x86_64.flatpak",
        ],
      },
    });
    expect(out).toContain("OK Quiver Launcher installed");
    expect(ran).toContain("/releases/download/v1/QuiverLauncher_4.3.0_x86_64.flatpak -o");
    expect(ran).toMatch(/flatpak install --user --noninteractive --or-update .*app\.flatpak/);
    expect(ran).not.toContain("api.github.com");
  });

  it("takes flatpak's refusal of the version already there as up to date", () => {
    // Flatpak 1.14.6 updates an older copy from a bundle, and answers the same
    // version again with this error and exit 1 (December 2026).
    const files = { [QUIVER]: ["QuiverLauncher_4.3.0_x86_64.flatpak"] };
    const refuse = (why: string) =>
      `[ "$1" = install ] || exit 0; echo "Error: ${why}" >&2; exit 1`;
    const same = run(["quiver"], {
      files,
      flatpak: refuse("Failed to install bundle x: x already installed"),
    });
    expect(same.out).toContain("OK Quiver Launcher is already up to date");
    expect(same.out).not.toContain("WARN");
    const broken = run(["quiver"], { files, flatpak: refuse("No space left on device") });
    expect(broken.out).toContain("WARN failed: Quiver Launcher: the Flatpak would not install");
    expect(broken.out).toContain("REACHED-THE-END");
  });

  it("finds the newest release of a project that only ships pre-releases", () => {
    const { out, ran, home } = run(["recomplauncher"], {
      files: { [RECOMP]: ["RecompLauncher_0.95.0-beta.2_amd64.AppImage"] },
    });
    expect(out).toContain("OK RecompLauncher installed");
    expect(ran).toContain("releases.atom");
    expect(ran).not.toContain("releases/latest");
    expect(existsSync(join(home, "Applications/RecompLauncher.AppImage"))).toBe(true);
    expect(
      readFileSync(join(home, ".local/share/applications/bootible-RecompLauncher.desktop"), "utf8"),
    ).toMatch(/^Exec="\/.+\/Applications\/RecompLauncher\.AppImage"$/m);
  });

  it("names the app and carries on when a release has no file for the Deck", () => {
    const { out } = run(["quiver", "recomplauncher"], {
      files: { [QUIVER]: ["notes.txt"], [RECOMP]: ["RecompLauncher_1.0.0_amd64.AppImage"] },
    });
    expect(out).toContain("WARN failed: Quiver Launcher: its GitHub page names no download");
    expect(out).toContain("OK RecompLauncher installed");
    expect(out).toContain("REACHED-THE-END");
  });

  it("keeps the copy already there when a download stops", () => {
    const { out, home } = run(["recomplauncher"], {
      files: { [RECOMP]: ["RecompLauncher_1.0.0_amd64.AppImage"] },
      download: false,
    });
    expect(out).toContain("WARN failed: RecompLauncher: the download stopped");
    expect(out).toContain("REACHED-THE-END");
    expect(existsSync(join(home, "Applications/RecompLauncher.AppImage.part"))).toBe(false);
  });
});
