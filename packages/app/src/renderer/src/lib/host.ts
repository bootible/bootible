/**
 * The system the app itself runs on (not the device being set up). Writing a
 * drive works differently on each: Windows picks a drive letter and asks with
 * UAC, a Mac picks a whole disk and asks for the Mac's password.
 */

/** True when the app runs on a Mac. */
export const onMac = (): boolean => window.bootible?.hostOs === "mac";

/**
 * True when the app is being driven by a finger or a controller (lib/input-mode).
 * Windows shows its permission prompt on a screen of its own, where the app's
 * controller navigation does not reach: there the person is told to tap.
 */
const handsOn = (): boolean => document.documentElement.dataset.targets === "large";

/** How to say yes to Windows, for whatever the person is holding. */
const sayYes = (): string => (handsOn() ? "Tap Yes on the screen." : "Choose Yes on the prompt.");

/** What the write screen says while the system's permission prompt is up. */
export const permissionPrompt = (): string =>
  onMac()
    ? "Waiting for your Mac's password. Enter it in the macOS prompt and choose OK."
    : `Waiting for Windows permission. ${sayYes()}`;

/** Said before an action that brings up the Windows permission prompt. */
export const permissionAhead = (): string => `Windows asks for permission first. ${sayYes()}`;
