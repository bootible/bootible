/**
 * The system the app itself runs on (not the device being set up). Writing a
 * drive works differently on each: Windows picks a drive letter and asks with
 * UAC; a Mac or Linux picks a whole disk and asks for the password.
 */

/** True when the app runs on a Mac. */
export const onMac = (): boolean => window.bootible?.hostOs === "mac";

/** True when the app runs on Linux, a Steam Deck in Desktop Mode included. */
export const onLinux = (): boolean => window.bootible?.hostOs === "linux";

/** True where drives are picked as whole disks, by number, because they have no letters. */
export const wholeDisks = (): boolean => onMac() || onLinux();

/** What the write screen says while the system's permission prompt is up. On
 *  Linux the writer gets things ready first and asks for the password just
 *  before it writes, so it says so. */
export const permissionPrompt = (): string =>
  onMac()
    ? "Waiting for your Mac's password. Enter it in the macOS prompt and choose OK."
    : onLinux()
      ? "Getting ready. Your password is asked for just before the drive is written."
      : "Waiting for Windows permission. Choose Yes on the prompt.";
