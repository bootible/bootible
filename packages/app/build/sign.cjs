// electron-builder sign hook: signs each Windows executable with the Certum
// "Open Source Developer" certificate, which lives in Certum's SimplySign cloud.
// The certificate appears in the current user's store only while SimplySign
// Desktop is connected; without it the build stays unsigned and says so. If
// SimplySign drops between finding the certificate and signing, signtool fails;
// that build also stays unsigned and says so, and is not lost.
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const SUBJECT = "CN=Open Source Developer Gavin McFall";
// Certum's RFC 3161 timestamp server (Certum's signtool guide).
const TIMESTAMP_URL = "http://time.certum.pl";

// bootible's own executables, by file name: the app (bootible.exe), the NSIS
// installer (bootible-setup-<version>.exe, nsis.artifactName in
// electron-builder.yml) and its uninstaller, which electron-builder builds as
// bootible-setup-<version>.__uninstaller.exe beside it. electron-builder also
// passes its bundled elevate.exe, which isn't ours to sign.
const OURS = [/^bootible\.exe$/i, /^bootible-setup-.+\.exe$/i];

/** Whether the sign hook signs this file. */
function isOurs(file) {
  const name = path.basename(file);
  return OURS.some((pattern) => pattern.test(name));
}

let thumbprint;
let warned = false;

function unsigned(reason) {
  if (warned) return;
  console.warn(`  • not signed: ${reason}`);
  warned = true;
}

function findThumbprint() {
  if (thumbprint !== undefined) return thumbprint;
  const script = [
    "Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert",
    `| Where-Object { $_.Subject -like '${SUBJECT},*' -and $_.NotAfter -gt (Get-Date) }`,
    "| Sort-Object NotAfter -Descending | Select-Object -First 1 -ExpandProperty Thumbprint",
  ].join(" ");
  // Windows PowerShell rebuilds its own module path when none is set. Run from
  // PowerShell 7, it would inherit 7's path, fail to load its certificate
  // provider and reject -CodeSigningCert.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toLowerCase() === "psmodulepath") delete env[key];
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env,
  });
  thumbprint = out.trim() || null;
  return thumbprint;
}

function findSigntool() {
  const kits = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const versions = fs.existsSync(kits) ? fs.readdirSync(kits).filter((d) => /^10\./.test(d)) : [];
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const exe = path.join(kits, v, "x64", "signtool.exe");
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error(`signtool.exe not found under ${kits}: install the Windows SDK signing tools`);
}

exports.isOurs = isOurs;
exports.SUBJECT = SUBJECT;

exports.default = async function sign(configuration) {
  if (!isOurs(configuration.path)) return;
  const thumb = findThumbprint();
  if (!thumb) {
    unsigned(`no "${SUBJECT}" certificate. Connect SimplySign Desktop to sign.`);
    return;
  }
  const signtool = findSigntool();
  try {
    execFileSync(
      signtool,
      [
        "sign",
        "/sha1",
        thumb,
        "/fd",
        "sha256",
        "/tr",
        TIMESTAMP_URL,
        "/td",
        "sha256",
        "/d",
        "bootible",
        "/du",
        "https://github.com/bootible/bootible",
        configuration.path,
      ],
      { stdio: "inherit" },
    );
  } catch (err) {
    // Forget the certificate so the next exe in this build doesn't try it again.
    thumbprint = null;
    const code = err.status ?? err.code ?? "no exit code";
    unsigned(
      `signtool failed (${code}). SimplySign Desktop may have disconnected; reconnect it and build again to sign.`,
    );
  }
};
