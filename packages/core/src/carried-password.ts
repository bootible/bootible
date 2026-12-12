// A saved Sunshine password carried inside a script made on bootible.dev.
//
// The person unlocked it on their phone (docs/v2/design-web-signin.md, choice
// B), so the script can set it without asking them to type on the handheld.
// The script holds it on one line, as base64 so no character in it can end a
// quote, and takes that line's value out of its own file as soon as it has been
// used. A script that is run again finds the line empty and asks, as a script
// made without a saved password does.
//
// A password typed on the page is never carried: only one that came from the
// account, through the phone.

import { toB64 } from "./cloud-crypto";
import { psQuote } from "./ps-command";

export const PASSWORD_REMOVED = "Removed the Sunshine password from this script.";
export const PASSWORD_NOT_REMOVED =
  "Couldn't remove the Sunshine password from this script. Delete the file when you're done.";

const b64 = (text: string): string => toB64(new TextEncoder().encode(text));
const sh = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

/**
 * The Steam Deck script's Sunshine sign-in step, with the password carried.
 * `quotedUser` is already quoted for bash. Needs `ok`, `warn` and
 * `BOOTIBLE_SELF` (the script's own path) from the script around it.
 */
export function deckCarriedPassword(quotedUser: string, pass: string): string {
  return `BOOTIBLE_SUN_B64='${b64(pass)}'
_sunpass=""
if [ -n "$BOOTIBLE_SUN_B64" ]; then _sunpass="$(printf '%s' "$BOOTIBLE_SUN_B64" | base64 -d 2>/dev/null || true)"; fi
if [ -z "$_sunpass" ]; then
  printf '\\nSunshine password for %s: ' ${quotedUser}
  read -rs _sunpass || true; echo
fi
flatpak run dev.lizardbyte.app.Sunshine --creds ${quotedUser} "$_sunpass" 2>/dev/null && ok "Sunshine credentials set" || warn "set Sunshine creds at https://localhost:47990"
unset _sunpass
if [ -n "$BOOTIBLE_SUN_B64" ]; then
  # The password has been used, so it comes out of this file now, not at the end:
  # a run that is cut short must not leave it behind.
  if [ -f "\${BOOTIBLE_SELF:-}" ] && sed -i "s/^BOOTIBLE_SUN_B64='[^']*'\\$/BOOTIBLE_SUN_B64=''/" "$BOOTIBLE_SELF" 2>/dev/null && ! grep -q "^BOOTIBLE_SUN_B64='[^']" "$BOOTIBLE_SELF"; then
    ok ${sh(PASSWORD_REMOVED)}
  else
    warn ${sh(PASSWORD_NOT_REMOVED)}
  fi
fi
unset BOOTIBLE_SUN_B64`;
}

/** The Windows script's password step: the carried one, else asked for. Sets $bootSunPass. */
export function windowsCarriedPrompt(pass: string): string {
  return `$bootSunB64 = '${b64(pass)}'
$bootSunPass = ''
if ($bootSunB64) { try { $bootSunPass = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($bootSunB64)) } catch {} }
if (-not $bootSunPass) {
  try {
    $bootSec = Read-Host 'Choose a Sunshine password' -AsSecureString
    $bootSunPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($bootSec))
  } catch {}
}
`;
}

/**
 * Takes the carried password out of one copy of the Windows script. There are
 * two copies: the .cmd the person downloaded, and the .ps1 its first lines put
 * in the temp folder. Answers 'removed', 'none' (nothing to take out) or 'failed'.
 */
export const WINDOWS_REMOVE_PASSWORD = `function Remove-BootibleSunPass($bootFile) {
  try {
    if (-not $bootFile -or -not (Test-Path -LiteralPath $bootFile)) { return 'failed' }
    $bootBytes = [IO.File]::ReadAllBytes($bootFile)
    # The .ps1 copy starts with a byte-order mark and the .cmd must not: keep whichever it had.
    $bootBom = $bootBytes.Length -ge 3 -and $bootBytes[0] -eq 0xEF -and $bootBytes[1] -eq 0xBB -and $bootBytes[2] -eq 0xBF
    $bootText = [IO.File]::ReadAllText($bootFile)
    $bootFind = '(?m)^\\$bootSunB64 = ''[^'']+'''
    if (-not [regex]::IsMatch($bootText, $bootFind)) { return 'none' }
    [IO.File]::WriteAllText($bootFile, [regex]::Replace($bootText, $bootFind, '$$bootSunB64 = '''''), (New-Object Text.UTF8Encoding $bootBom))
    if ([regex]::IsMatch([IO.File]::ReadAllText($bootFile), $bootFind)) { return 'failed' }
    return 'removed'
  } catch { return 'failed' }
}`;

/** Run in the second (working) window, right after the password has been set. */
export const WINDOWS_REMOVE_AFTER_USE = `if ($bootSunB64) {
  # The password has been used, so it comes out of this file now, not at the end.
  if ((Remove-BootibleSunPass $PSCommandPath) -eq 'failed') { Write-Strip ${psQuote(PASSWORD_NOT_REMOVED)} } else { Write-Strip ${psQuote(PASSWORD_REMOVED)} }
  $bootSunB64 = ''
}`;

/** Run in the first window once the second has started: the downloaded .cmd
 *  is not the copy that is running, so it loses the password straight away. */
export const WINDOWS_REMOVE_FROM_DOWNLOAD = `  if ($env:BOOTIBLE_CMD) {
    $bootTaken = Remove-BootibleSunPass $env:BOOTIBLE_CMD
    if ($bootTaken -eq 'removed') { Write-Host ${psQuote(PASSWORD_REMOVED)} }
    if ($bootTaken -eq 'failed') { Write-Host ${psQuote(PASSWORD_NOT_REMOVED)} -ForegroundColor Yellow }
  }`;
