// The device script's block for apps from a maker's own site, as a runnable
// script, for the two-account check on a Windows runner (two-accounts.ps1).
//   npx tsx test/windows-real/maker-block.mts <script.ps1> <log file> <apps.json>
//
// The block is the one the setup script carries (packages/core/src/maker-download.ts),
// for the two apps that unpack an archive: Dolphin and 8BitDo Ultimate Software.
// Its log function writes each line to the log file, and the script first
// records who it runs as, so the check can say what Windows gave it. The apps'
// names, folders and programs go to apps.json for the check to look for.
import { writeFileSync } from "node:fs";
import { generateMakerDownloadInstall } from "@bootible/core";
import { getSelectedMakerDownloads } from "../../packages/core/src/apps.ts";

const [script, log, appsFile] = process.argv.slice(2);
if (!script || !log || !appsFile) {
  console.error("usage: maker-block.mts <script.ps1> <log file> <apps.json>");
  process.exit(2);
}

const apps = getSelectedMakerDownloads(["dolphin", "8bitdo"]);
if (apps.length !== 2 || apps.some((a) => a.kind !== "archive")) {
  console.error("Dolphin and 8BitDo are no longer both archives from a maker's site.");
  process.exit(1);
}

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;
const text = `$ErrorActionPreference = 'Continue'
$bootLog = ${psq(log)}
function Write-Bootible([string]$Line) { Add-Content -LiteralPath $bootLog -Value $Line -Encoding utf8 }
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
Write-Bootible "ran as $($me.Name)"
Write-Bootible "elevated $(([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"
Write-Bootible "session $((Get-Process -Id $PID).SessionId)"
Write-Bootible "own LOCALAPPDATA $env:LOCALAPPDATA"

${generateMakerDownloadInstall(apps)}
Write-Bootible 'block finished'
`;
// A byte order mark, so Windows PowerShell 5.1 reads the file as UTF-8.
writeFileSync(script, `\uFEFF${text}`, "utf8");
const found = apps.map((a) => ({
  name: a.name,
  folder: a.kind === "archive" ? a.folder : "",
  exe: a.kind === "archive" ? a.exe : "",
}));
writeFileSync(appsFile, JSON.stringify(found), "utf8");
console.log(`wrote ${script} and ${appsFile}`);
