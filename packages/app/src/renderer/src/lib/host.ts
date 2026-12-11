/**
 * The system the app itself runs on (not the device being set up). Writing a
 * drive works differently on each: Windows picks a drive letter and asks with
 * UAC, a Mac picks a whole disk and asks for the Mac's password.
 */

/** True when the app runs on a Mac. */
export const onMac = (): boolean => window.bootible?.hostOs === "mac";

/** What the write screen says while the system's permission prompt is up. */
export const permissionPrompt = (): string =>
  onMac()
    ? "Waiting for your Mac's password. Enter it in the macOS prompt and choose OK."
    : "Waiting for Windows permission. Choose Yes on the prompt.";
