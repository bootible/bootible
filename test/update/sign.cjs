// The sign hook for the Windows update test's builds (test/update/builder.cjs).
// It signs bootible's own executables with a throwaway certificate that the CI job
// makes (BOOTIBLE_CI_SIGN_THUMBPRINT, in the runner's CurrentUser\My store).
// Unlike build/sign.cjs it never leaves a file unsigned: a test build that is not
// signed as asked would make the test prove nothing, so the build fails instead.
"use strict";

const { execFileSync } = require("node:child_process");
const { isOurs } = require("../../packages/app/build/sign.cjs");

exports.default = async function sign(configuration) {
  if (process.env.BOOTIBLE_CI_UPDATE_TEST !== "1") {
    throw new Error("test/update/sign.cjs is for the Windows update test in CI only.");
  }
  if (!isOurs(configuration.path)) return;
  const thumbprint = process.env.BOOTIBLE_CI_SIGN_THUMBPRINT;
  if (!/^[0-9A-F]{40}$/i.test(thumbprint ?? "")) {
    throw new Error("test/update/sign.cjs: BOOTIBLE_CI_SIGN_THUMBPRINT is not a thumbprint.");
  }
  // No timestamp: the certificate lives for the job only, and a timestamp
  // server is one more thing on the network that could fail the build.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$cert = Get-Item -LiteralPath 'Cert:\\CurrentUser\\My\\${thumbprint}'`,
    "$sig = Set-AuthenticodeSignature -LiteralPath $env:BOOTIBLE_SIGN_FILE -Certificate $cert -HashAlgorithm SHA256",
    "if ($sig.Status -ne 'Valid') { throw \"not signed: $($sig.Status) $($sig.StatusMessage)\" }",
  ].join("; ");
  execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, BOOTIBLE_SIGN_FILE: configuration.path },
    stdio: "inherit",
  });
};
