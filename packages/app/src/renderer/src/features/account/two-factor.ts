// What turning two-factor on shows: the address an authenticator app scans, as
// a picture, and the key inside it for typing by hand.
import QRCode from "qrcode";

/** The otpauth:// address as a picture (a data: address, which the page's policy allows). */
export function twoFactorPicture(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { margin: 1, width: 200 });
}

/** The key inside the address, in groups of four. Empty when the address has none. */
export function twoFactorKey(uri: string): string {
  try {
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    return secret.replace(/(.{4})(?=.)/g, "$1 ");
  } catch {
    return "";
  }
}
