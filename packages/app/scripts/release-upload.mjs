// Uploads a built release to its GitHub release, for the app's own updates
// (src/main/app-update.ts). Run on the Windows PC that built and signed it:
//
//   node packages/app/scripts/release-upload.mjs v2.0.0-alpha.2
//   node packages/app/scripts/release-upload.mjs v2.0.0-alpha.2 --dry-run
//   node packages/app/scripts/release-upload.mjs v2.0.0-alpha.2 --dist D:\some\dist
//
// It uploads, with `gh release upload --clobber`, to the release that already
// exists for the tag:
//   - the signed installer (bootible-setup-<version>.exe), its .blockmap and
//     its update file;
//   - the Linux AppImage and its update file, when they are in the folder too
//     (from the Release workflow's bootible-linux artifact);
//   - the Mac dmgs and zips, their .blockmaps and their update file, when they
//     are in the folder too (from the bootible-mac artifact, signed and
//     notarised by the Release workflow);
//   - the Android app, bootible-android.apk, when it is in the folder too (from
//     the bootible-android artifact). The Android app looks for that name.
//
// Before uploading it checks that the installer is signed by bootible's
// certificate (Get-AuthenticodeSignature), and that each update file's sha512
// and version match the files beside it and the tag. Devices refuse an
// installer that is not signed by that certificate, so uploading one would only
// stop updates. See CODE_SIGNING_POLICY.md for the whole release.
//
// The update files are named for the version's channel, as electron-builder
// writes them and electron-updater asks for them: alpha.yml, alpha-linux.yml
// and alpha-mac.yml for 2.0.0-alpha.2, latest.yml, latest-linux.yml and
// latest-mac.yml for a release with no pre-release part.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = "bootible/bootible";
/** The Android app's file on every release (android/app/.../SelfUpdate.kt). */
export const ANDROID_APK = "bootible-android.apk";
/** The certificate subject the sign hook signs with, and devices check for. */
export const SUBJECT = createRequire(import.meta.url)(join(here, "../build/sign.cjs")).SUBJECT;

/** The update channel of a version: its first pre-release part, or "latest".
 *  electron-builder takes it from the version and electron-updater asks for
 *  the same name, so 2.0.0-alpha.2 is "alpha". */
export function channelOf(version) {
  return /^\d+\.\d+\.\d+-([0-9A-Za-z-]+)/.exec(version)?.[1] ?? "latest";
}

/** A file's sha512, base64, as electron-builder writes it into its update file. */
export function sha512(file) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha512");
    createReadStream(file)
      .on("error", reject)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolvePromise(hash.digest("base64")));
  });
}

/** Check one update file (such as alpha.yml or alpha-linux.yml) against the file it
 *  names and the tag. Returns the files to upload and any problems found. */
async function checkUpdateFile(dist, name, version, hash) {
  const files = [];
  const problems = [];
  const infoPath = join(dist, name);
  const info = parse(readFileSync(infoPath, "utf8"));
  files.push(infoPath);
  if (info?.version !== version) {
    problems.push(`${name} is for version ${info?.version}, not ${version}.`);
  }
  const target = typeof info?.path === "string" ? join(dist, info.path) : null;
  if (!target || !existsSync(target)) {
    problems.push(`${name} names ${info?.path}, which is not in ${dist}.`);
    return { files, problems, target: null };
  }
  files.push(target);
  const actual = await hash(target);
  const listed = [info.sha512, ...(info.files ?? []).map((f) => f.sha512)].filter(Boolean);
  if (listed.length === 0 || listed.some((sum) => sum !== actual)) {
    problems.push(
      `${name} does not match ${info.path}: the file changed after the build (signed again?). Build it again.`,
    );
  }
  return { files, problems, target };
}

/** Check the Mac update file, which lists every Mac build (a dmg and a zip for
 *  each architecture), against those files and the tag. */
async function checkMacUpdateFile(dist, name, version, hash) {
  const files = [join(dist, name)];
  const problems = [];
  const info = parse(readFileSync(join(dist, name), "utf8"));
  if (info?.version !== version) {
    problems.push(`${name} is for version ${info?.version}, not ${version}.`);
  }
  const listed = Array.isArray(info?.files) ? info.files : [];
  if (!listed.some((f) => typeof f?.url === "string" && f.url.endsWith(".zip"))) {
    problems.push(`${name} lists no zip, and the Mac app updates only from a zip. Build it again.`);
  }
  for (const entry of listed) {
    const file = join(dist, String(entry?.url));
    if (!existsSync(file)) {
      problems.push(`${name} names ${entry?.url}, which is not in ${dist}.`);
      continue;
    }
    files.push(file);
    if ((await hash(file)) !== entry.sha512) {
      problems.push(`${name} does not match ${entry.url}: the file changed after the build. Build it again.`);
    }
    if (existsSync(`${file}.blockmap`)) files.push(`${file}.blockmap`);
  }
  return { files, problems };
}

/** What to upload from `dist` for `tag`, and what is wrong with it. */
export async function planUpload(dist, tag, hash = sha512) {
  const version = tag.replace(/^v/, "");
  const channel = channelOf(version);
  const winInfo = `${channel}.yml`;
  const linuxInfo = `${channel}-linux.yml`;
  const macInfo = `${channel}-mac.yml`;
  const files = [];
  const problems = [];
  let installer = null;

  if (!existsSync(join(dist, winInfo))) {
    problems.push(`There is no ${winInfo} in ${dist}. Build the installer first.`);
  } else {
    const win = await checkUpdateFile(dist, winInfo, version, hash);
    files.push(...win.files);
    problems.push(...win.problems);
    installer = win.target;
    if (installer) {
      const blockmap = `${installer}.blockmap`;
      if (existsSync(blockmap)) files.push(blockmap);
      else problems.push(`${blockmap} is missing. Build the installer again.`);
    }
  }

  if (existsSync(join(dist, linuxInfo))) {
    const linux = await checkUpdateFile(dist, linuxInfo, version, hash);
    files.push(...linux.files);
    problems.push(...linux.problems);
  }

  if (existsSync(join(dist, macInfo))) {
    const mac = await checkMacUpdateFile(dist, macInfo, version, hash);
    files.push(...mac.files);
    problems.push(...mac.problems);
  }

  if (existsSync(join(dist, ANDROID_APK))) files.push(join(dist, ANDROID_APK));

  return { files, problems, installer };
}

/** The Authenticode signature on a file, as Windows reports it. */
export function readSignature(file) {
  const script = [
    "$s = Get-AuthenticodeSignature -LiteralPath $env:BOOTIBLE_SIGNED_FILE;",
    "[pscustomobject]@{ Status = [string]$s.Status; Subject = $s.SignerCertificate.Subject }",
    "| ConvertTo-Json -Compress",
  ].join(" ");
  // Like build/sign.cjs: Windows PowerShell rebuilds its own module path only
  // when none is set.
  const env = { ...process.env, BOOTIBLE_SIGNED_FILE: file };
  for (const key of Object.keys(env)) if (key.toLowerCase() === "psmodulepath") delete env[key];
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env,
  });
  const parsed = JSON.parse(out);
  return { status: parsed.Status, subject: parsed.Subject ?? "" };
}

/** Whether a signature is valid and bootible's own. */
export function signedByBootible(signature) {
  const subject = signature.subject ?? "";
  return (
    signature.status === "Valid" && (subject === SUBJECT || subject.startsWith(`${SUBJECT},`))
  );
}

async function main(argv) {
  const args = argv.slice(2);
  let tag;
  let dist = join(here, "../dist");
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dry-run") dryRun = true;
    else if (args[i] === "--dist") dist = resolve(args[++i] ?? "");
    else tag ??= args[i];
  }
  if (!tag || !/^v\d+\.\d+\.\d+/.test(tag)) {
    console.error("Usage: node packages/app/scripts/release-upload.mjs <tag, e.g. v2.0.0-alpha.2> [--dist <folder>] [--dry-run]");
    return 2;
  }
  if (process.platform !== "win32") {
    console.error("Run this on Windows: it checks the installer's signature with Windows' own tools.");
    return 2;
  }

  const plan = await planUpload(dist, tag);
  if (plan.installer) {
    const signature = readSignature(plan.installer);
    if (!signedByBootible(signature)) {
      plan.problems.push(
        `${plan.installer} is not signed by "${SUBJECT}" (status ${signature.status}, signer "${signature.subject}"). Connect SimplySign Desktop and build again: devices refuse an update that isn't signed.`,
      );
    }
  }
  if (plan.problems.length > 0) {
    console.error("Nothing was uploaded:");
    for (const problem of plan.problems) console.error(`  - ${problem}`);
    return 1;
  }

  console.log(`Uploading to ${REPO} release ${tag}:`);
  for (const file of plan.files) console.log(`  ${file}`);
  if (dryRun) {
    console.log("Dry run: nothing was uploaded.");
    return 0;
  }
  execFileSync("gh", ["release", "upload", tag, ...plan.files, "--clobber", "--repo", REPO], {
    stdio: "inherit",
  });
  console.log("Done. Devices on an earlier version download it at their next check.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
