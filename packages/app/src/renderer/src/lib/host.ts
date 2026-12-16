/**
 * The system the app itself runs on (not the device being set up). Writing a
 * drive works differently on each: Windows picks a drive letter and asks with
 * UAC; a Mac or Linux picks a whole disk and asks for the password.
 */

/** True when the app runs on a Mac. */
export const onMac = (): boolean => window.bootible?.hostOs === "mac";

/** True when the app runs on Linux, a Steam Deck in Desktop Mode included. */
export const onLinux = (): boolean => window.bootible?.hostOs === "linux";

/** What copy calls the computer the app runs on. */
export const thisComputer = (): string =>
  onMac() ? "this Mac" : onLinux() ? "this computer" : "this PC";

/** True where drives are picked as whole disks, by number, because they have no letters. */
export const wholeDisks = (): boolean => onMac() || onLinux();

/**
 * True when the app is being driven by a finger or a controller (lib/input-mode).
 * Windows shows its permission prompt on a screen of its own, where the app's
 * controller navigation does not reach: there the person is told to tap.
 */
const handsOn = (): boolean => document.documentElement.dataset.targets === "large";

/** How to say yes to Windows, for whatever the person is holding. */
const sayYes = (): string => (handsOn() ? "Tap Yes on the screen." : "Choose Yes on the prompt.");

/** What the write screen says while the system's permission prompt is up. On
 *  Linux the writer gets things ready first and asks for the password just
 *  before it writes, so it says so. */
export const permissionPrompt = (): string =>
  onMac()
    ? "Waiting for your Mac's password. Enter it in the macOS prompt and choose OK."
    : onLinux()
      ? "Getting ready. Your password is asked for just before the drive is written."
      : `Waiting for Windows permission. ${sayYes()}`;

/** Said before an action that brings up the Windows permission prompt. */
export const permissionAhead = (): string => `Windows asks for permission first. ${sayYes()}`;

/** Close bootible and open it again. Resolves to why it didn't, or "" when it will. */
export async function reopenApp(): Promise<string> {
  const failed = "Couldn't reopen bootible. Quit it, then open it again.";
  try {
    const result = await window.bootible?.reopenApp?.();
    return result?.ok ? "" : (result?.error?.message ?? failed);
  } catch {
    return failed;
  }
}
