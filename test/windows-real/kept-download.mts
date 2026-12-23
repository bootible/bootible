// Kept downloads and the Windows download's speed, on a Windows runner.
//   npx tsx test/windows-real/kept-download.mts
//
// Runs the app's real path for the Ally clean-install stick's image without the
// app window: windowsIsoArgs (packages/app/src/main/iso-source.ts) chooses the
// writer's arguments as writeUsb does, and prepare-usb.ps1 runs with them, as
// the app runs it, but not elevated through a prompt (the runner already is).
//
// The first write has nothing kept, so Microsoft is asked for a link, as the app
// asks, and the writer downloads the image with BITS straight to where it is kept. The
// second write must use the kept file: no link asked for, nothing transferred,
// and the same bytes (SHA-256 before and after). Each write checks the image
// (it mounts the ISO and reads its install image) and then stops at choosing the
// USB drive, because the runner has none: nothing is erased. The kept folder is
// on the runner's drive with the most free space.
//
// Microsoft may refuse a data-centre address. That is reported as "Microsoft
// refused this runner" with its detail, and the script exits 0: a failure here
// means bootible is wrong, not that Microsoft said no.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, readFileSync, statfsSync, statSync } from "node:fs";
import { join } from "node:path";
import { findKept } from "../../packages/app/src/main/kept-downloads.ts";
import { ISO_CATALOG, windowsIsoArgs } from "../../packages/app/src/main/iso-source.ts";
import { fetchWindowsIsoLink } from "../../packages/app/src/main/windows-iso-link.ts";
import { stageMediaPlan } from "../../packages/app/src/main/media-staging.ts";
import { L1_PAYLOADS } from "../matrix/l1/payloads.mts";

const GB = 1024 ** 3;
/** The ISO is about 7 GB; leave room for the rest of the job. */
const NEEDED_BYTES = 12 * GB;
/** The language a New Zealand handheld is set up in. */
const ISO_ID = "win11-latest-en-intl";
const WRITER = join(process.cwd(), "packages", "app", "resources", "prepare-usb.ps1");
/** Where prepare-usb.ps1 stops on a machine with no USB drive: before it erases anything. */
const NO_STICK = /No removable USB disk found|not in the removable-USB list/;
const MICROSOFT_REFUSED = /^Couldn't get a download link from Microsoft:|^ISO download did not complete/;

const summary: string[] = ["## Items 18 and 19: kept downloads and Windows download speed", ""];
function finish(code: number): never {
  const text = `${summary.join("\n")}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
  process.exit(code);
}
function notChecked(why: string): never {
  summary.push(`**Not checked:** ${why}`);
  console.log(`::warning title=Kept download not checked::${why}`);
  finish(0);
}
function fail(why: string): never {
  summary.push(`**Failed:** ${why}`);
  console.log(`::error title=Kept download::${why}`);
  finish(1);
}

interface Line {
  /** Seconds since the write started, when this line was first seen. */
  at: number;
  pct: number;
  message: string;
  status: string;
}

/** Run prepare-usb.ps1 with these image arguments, reading its progress file as it goes. */
async function write(name: string, isoArgs: string[], bundle: { dir: string; planFile: string }) {
  const progress = join(work, `${name}.ndjson`);
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const call = [
    `& ${q(WRITER)}`,
    `-BundleDir ${q(bundle.dir)}`,
    `-PlanFile ${q(bundle.planFile)}`,
    "-DiskNumber 99",
    "-Force",
    "-Confirm:$false",
    `-ProgressFile ${q(progress)}`,
    ...isoArgs,
  ].join(" ");
  const started = Date.now();
  const lines: Line[] = [];
  const read = () => {
    if (!existsSync(progress)) return;
    const all = readFileSync(progress, "utf8").split(/\r?\n/).filter(Boolean);
    for (const raw of all.slice(lines.length)) {
      const p = JSON.parse(raw) as Omit<Line, "at">;
      const line = { ...p, at: (Date.now() - started) / 1000 };
      lines.push(line);
      console.log(`[${name} ${line.at.toFixed(0)}s] ${line.pct}% ${line.status}: ${line.message}`);
    }
  };
  const child = spawn(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", call],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  const timer = setInterval(read, 1000);
  const exit = await new Promise<number | null>((resolve) => child.on("close", resolve));
  clearInterval(timer);
  read();
  const seconds = (Date.now() - started) / 1000;
  return { lines, exit, seconds, last: lines.at(-1) };
}

function sha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

// --- The drive with the most room ------------------------------------------------
const drives = ["C:\\", "D:\\"].filter((d) => existsSync(d));
const free = drives.map((d) => {
  const s = statfsSync(d);
  return { drive: d, bytes: s.bavail * s.bsize };
});
free.sort((a, b) => b.bytes - a.bytes);
const roomiest = free[0];
summary.push(
  `- Free space: ${free.map((f) => `${f.drive} ${(f.bytes / GB).toFixed(1)} GB`).join(", ")}.`,
);
if (!roomiest || roomiest.bytes < NEEDED_BYTES) {
  notChecked(`no drive on this runner has ${NEEDED_BYTES / GB} GB free for the Windows image.`);
}
const work = join(roomiest.drive, "bootible-kept-download");
/** Stands in for the app's own downloads folder (paths.ts, downloadsDir). */
const keptRoot = join(work, "downloads");
summary.push(`- Kept downloads folder: \`${keptRoot}\`.`);

const option = ISO_CATALOG.find((o) => o.id === ISO_ID);
if (!option) fail(`${ISO_ID} is not in the app's ISO catalog.`);
summary.push(`- Image: ${option.label}.`, "");
const ref = { kind: "windows-iso", isoId: option.id } as const;
const payload = L1_PAYLOADS["win11-home"];
if (!payload) fail("the win11-home payload is not in L1_PAYLOADS.");
const bundle = stageMediaPlan(payload(), join(work, "bundle"));

// --- First write: nothing kept, so Microsoft's download ----------------------------
if (await findKept(keptRoot, ref)) fail(`a download was already kept in ${keptRoot} before the first write.`);
let firstArgs: string[];
try {
  firstArgs = await windowsIsoArgs(keptRoot, option.id, fetchWindowsIsoLink);
} catch (error) {
  const message = (error as Error).message;
  if (!MICROSOFT_REFUSED.test(message)) throw error;
  summary.push("### Microsoft refused this runner", "", "```", message, "```");
  notChecked("Microsoft refused this runner, so nothing was downloaded. The detail is above.");
}
if (!firstArgs.some((a) => a.startsWith("-IsoSavePath "))) {
  fail(`with nothing kept, the writer was not asked to keep its download: ${firstArgs.join(" ")}`);
}
const first = await write("first", firstArgs, bundle);
if (first.last?.status === "error" && MICROSOFT_REFUSED.test(first.last.message)) {
  summary.push("### Microsoft refused this runner", "", "```", first.last.message, "```");
  notChecked("Microsoft refused this runner, so nothing was downloaded. The detail is above.");
}
const downloading = first.lines.find((l) => /^Downloading/.test(l.message));
const checking = first.lines.find((l) => l.message.startsWith("Checking the Windows ISO"));
if (!downloading || !checking) {
  fail(`the first write did not download and check the image. It ended: ${first.last?.message ?? `exit ${first.exit}, no progress`}`);
}
if (!first.lines.some((l) => l.message.startsWith("Selecting the USB disk")) || !NO_STICK.test(first.last?.message ?? "")) {
  fail(`after the download the first write did not stop at choosing the USB drive. It ended: ${first.last?.message}`);
}
const kept = await findKept(keptRoot, ref);
if (!kept) fail(`the download was not kept in ${keptRoot}.`);
const seconds = Math.max(checking.at - downloading.at, 1);
const mbPerSecond = kept.sizeBytes / 1024 ** 2 / seconds;
const mbitPerSecond = (kept.sizeBytes * 8) / 1e6 / seconds;
const before = await sha256(kept.path);
const savedAt = statSync(kept.path).mtimeMs;
summary.push(
  "### First write: downloaded from Microsoft",
  "",
  `| Size | Transfer time | Speed |`,
  `|---|---|---|`,
  `| ${(kept.sizeBytes / GB).toFixed(2)} GB | ${seconds.toFixed(0)} s | **${mbPerSecond.toFixed(1)} MB/s** (${mbitPerSecond.toFixed(0)} Mbit/s) |`,
  "",
  `- Kept at \`${kept.path}\`, SHA-256 \`${before}\`.`,
  `- The image mounted and its install image was read; the write stopped at choosing the USB drive (${first.seconds.toFixed(0)} s in all).`,
  "",
);
console.log(`::notice title=Windows download speed::${mbPerSecond.toFixed(1)} MB/s (${(kept.sizeBytes / GB).toFixed(2)} GB in ${seconds.toFixed(0)} s)`);

// --- Second write: the kept download, and no second transfer -----------------------
const secondArgs = await windowsIsoArgs(keptRoot, option.id, async () => {
  throw new Error("the second write asked Microsoft for a link");
});
const expected = `-IsoPath '${kept.path.replace(/'/g, "''")}'`;
if (secondArgs.length !== 1 || secondArgs[0] !== expected) {
  fail(`the second write was not given the kept download: ${secondArgs.join(" ")}`);
}
const second = await write("second", secondArgs, bundle);
const transferred = second.lines.filter((l) => /^Asking Microsoft|^Downloading/.test(l.message));
if (transferred.length > 0) fail(`the second write went to Microsoft again: ${transferred[0]?.message}`);
if (!second.lines.some((l) => l.message.startsWith("Checking the Windows ISO"))) {
  fail(`the second write did not check the kept image. It ended: ${second.last?.message}`);
}
if (!NO_STICK.test(second.last?.message ?? "")) {
  fail(`the second write did not stop at choosing the USB drive. It ended: ${second.last?.message}`);
}
const after = await sha256(kept.path);
if (after !== before) fail(`the kept download changed: SHA-256 ${before} before, ${after} after.`);
if (statSync(kept.path).mtimeMs !== savedAt) fail("the kept download was written again.");
summary.push(
  "### Second write: used the kept download",
  "",
  `- Given \`-IsoPath\` to the kept file; no link asked for and nothing downloaded.`,
  `- SHA-256 the same after the write, and the file was not written again.`,
  `- The image mounted and its install image was read; the write stopped at choosing the USB drive (${second.seconds.toFixed(0)} s in all).`,
  "",
  "**Passed.**",
);
finish(0);
