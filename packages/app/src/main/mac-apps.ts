/**
 * Installs a Mac app from its maker's own GitHub release: the disk image is
 * checked against the checksum GitHub publishes for it, the app's signature is
 * checked by macOS, and only then is it copied into Applications. Nothing is
 * opened or run, and an app that is already there is left alone.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

export interface MacApp {
  name: string;
  /** owner/name on GitHub. */
  repo: string;
  /** The release's disk image for this kind of Mac. */
  image: (arch: string) => RegExp;
  /** The oldest macOS its makers support, for an app that doesn't say so itself. */
  needsMacOS?: string;
}

export const SUNSHINE: MacApp = {
  name: "Sunshine",
  repo: "SunshineStream/Sunshine",
  image: (arch) =>
    arch === "arm64" ? /^Sunshine-macOS-arm64\.dmg$/ : /^Sunshine-macOS-x86_64\.dmg$/,
  needsMacOS: "15.0",
};

export const MOONLIGHT: MacApp = {
  name: "Moonlight",
  repo: "moonlight-stream/moonlight-qt",
  image: () => /^Moonlight-[\d.]+\.dmg$/,
};

/** An install stopped for a reason the person can read as it is. */
export class InstallRefused extends Error {}

export interface MacInstallDeps {
  run(cmd: string, args: string[], signal: AbortSignal): Promise<string>;
  fetch: typeof fetch;
  arch: string;
  /** Where apps live. The first one bootible may write to is used. */
  applications: string[];
}

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
}

const run: MacInstallDeps["run"] = (cmd, args, signal) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: "utf8", signal }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr })) : resolve(stdout),
    );
  });

const defaults = (): MacInstallDeps => ({
  run,
  fetch,
  arch: process.arch,
  applications: ["/Applications", join(homedir(), "Applications")],
});

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Whether version `have` is older than `need`, part by part ("15.2" < "15.10"). */
export function olderThan(have: string, need: string): boolean {
  const parts = (v: string): number[] => v.trim().split(".").map(Number);
  const [a, b] = [parts(have), parts(need)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

async function get(url: string, signal: AbortSignal, deps: MacInstallDeps): Promise<Response> {
  const res = await deps.fetch(url, { signal, headers: { "User-Agent": "bootible" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  return res;
}

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Install the app, or find it already installed. Throws when it can't. */
export async function installMacApp(
  app: MacApp,
  signal: AbortSignal,
  deps: MacInstallDeps = defaults(),
): Promise<"installed" | "already-installed"> {
  const bundle = `${app.name}.app`;
  if (deps.applications.some((dir) => existsSync(join(dir, bundle)))) return "already-installed";

  const latest = `https://api.github.com/repos/${app.repo}/releases/latest`;
  const release = (await (await get(latest, signal, deps)).json()) as { assets?: ReleaseAsset[] };
  const wanted = app.image(deps.arch);
  const asset = release.assets?.find((a) => wanted.test(a.name));
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "")?.[1];
  if (!asset || !digest) {
    throw new InstallRefused(`${app.name} has no download for this Mac in its latest release.`);
  }

  const work = await mkdtemp(join(tmpdir(), "bootible-app-"));
  const at = join(work, "image");
  let attached = false;
  try {
    const file = join(work, asset.name);
    const body = (await get(asset.browser_download_url, signal, deps)).body as WebReadableStream;
    await pipeline(Readable.fromWeb(body), createWriteStream(file), { signal });
    if ((await sha256(file)) !== digest) {
      throw new InstallRefused(
        `The ${app.name} download didn't match its maker's checksum, so it wasn't installed. Try again.`,
      );
    }

    await mkdir(at);
    await deps.run(
      "/usr/bin/hdiutil",
      ["attach", "-nobrowse", "-readonly", "-mountpoint", at, file],
      signal,
    );
    attached = true;
    const source = join(at, bundle);

    const plist = join(source, "Contents", "Info.plist");
    const needs = await deps
      .run("/usr/bin/plutil", ["-extract", "LSMinimumSystemVersion", "raw", plist], signal)
      .catch((error) => {
        if (signal.aborted || !app.needsMacOS) throw error;
        return app.needsMacOS;
      });
    const has = await deps.run("/usr/bin/sw_vers", ["-productVersion"], signal);
    if (olderThan(has, needs)) {
      throw new InstallRefused(
        `${app.name} needs macOS ${needs.trim()} or newer, and this Mac has ${has.trim()}.`,
      );
    }

    try {
      await deps.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", source], signal);
      await deps.run("/usr/sbin/spctl", ["--assess", "--type", "execute", source], signal);
    } catch (error) {
      if (signal.aborted) throw error;
      throw new InstallRefused(
        `macOS couldn't confirm who made the ${app.name} download, so it wasn't installed.`,
        { cause: error },
      );
    }

    const dir = deps.applications.find(writable) ?? (deps.applications.at(-1) as string);
    await mkdir(dir, { recursive: true });
    // Copied beside its place first, so a stopped copy never looks installed.
    const partial = join(dir, `.${bundle}.bootible`);
    try {
      await deps.run("/usr/bin/ditto", [source, partial], signal);
      await rename(partial, join(dir, bundle));
    } finally {
      await rm(partial, { recursive: true, force: true });
    }
    return "installed";
  } finally {
    // A cancel must still let go of the disk image, so this doesn't take its signal.
    const released =
      !attached ||
      (await deps
        .run("/usr/bin/hdiutil", ["detach", at, "-force"], new AbortController().signal)
        .then(
          () => true,
          () => false,
        ));
    if (released) await rm(work, { recursive: true, force: true });
  }
}
