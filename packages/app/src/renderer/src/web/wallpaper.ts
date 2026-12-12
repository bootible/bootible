// The Desktop Mode wallpaper on bootible.dev. The desktop app copies the image
// file onto a stick; a script made on the web is one file, so the picture is
// carried inside it. It is redrawn as a JPEG in the browser first, which caps
// its size and drops what a photo carries besides the picture (where and when
// it was taken). Downloading the script uploads nothing. "Send to my handheld"
// is the one place the picture leaves the browser, and the page says so there.

/** A 4K screen's long side: more than any handheld's desktop shows. */
export const MAX_WALLPAPER_EDGE = 3840;
/** The most a redrawn picture may weigh. The API refuses more than this too. */
export const MAX_WALLPAPER_BYTES = 3 * 1024 * 1024;

export interface WebWallpaper {
  /** The chosen file's name, shown beside the button. */
  name: string;
  /** The redrawn JPEG, as base64 text. */
  base64: string;
}

/** Why a picture could not be used, in words for the person. */
export class WallpaperError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WallpaperError";
  }
}

const NOT_A_PICTURE = "That file isn't a picture this browser can read. Choose a JPEG or PNG.";
const TOO_BIG = "That picture is too big to carry in a script, even shrunk. Choose a smaller one.";

let held: WebWallpaper | undefined;

/** The picture chosen on this page, if there is one. */
export function webWallpaper(): WebWallpaper | undefined {
  return held;
}

export function setWebWallpaper(wallpaper: WebWallpaper | undefined): void {
  held = wallpaper;
}

/** True for base64 text that decodes to a JPEG no bigger than the limit. */
export function isWallpaperBase64(text: unknown): text is string {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return false;
  if (text.length % 4 !== 0 || (text.length / 4) * 3 > MAX_WALLPAPER_BYTES + 2) return false;
  // A JPEG starts FF D8 FF, which is "/9j/" in base64.
  return text.startsWith("/9j/");
}

/** The browser's own file chooser, for one picture. Null when it is closed. */
function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** Redraws a picture as a JPEG that fits the limits. */
async function toJpeg(file: File): Promise<Uint8Array> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new WallpaperError(NOT_A_PICTURE);
  }
  const scale = Math.min(1, MAX_WALLPAPER_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new WallpaperError(NOT_A_PICTURE);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.9, 0.8, 0.65]) {
    const blob = await toBlob(canvas, quality);
    if (blob && blob.size <= MAX_WALLPAPER_BYTES) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new WallpaperError(TOO_BIG);
}

/** Base64 text back into the bytes it stands for. */
export function wallpaperBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In pieces: one call with every byte as an argument overflows the stack.
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * Asks for a picture and keeps it for the script. Returns its name, or null
 * when the chooser was closed. Throws a WallpaperError the screen can show.
 */
export async function chooseWallpaper(
  pick: () => Promise<File | null> = pickFile,
  encode: (file: File) => Promise<Uint8Array> = toJpeg,
): Promise<string | null> {
  const file = await pick();
  if (!file) return null;
  const bytes = await encode(file);
  if (bytes.length > MAX_WALLPAPER_BYTES) throw new WallpaperError(TOO_BIG);
  const base64 = toBase64(bytes);
  if (!isWallpaperBase64(base64)) throw new WallpaperError(NOT_A_PICTURE);
  held = { name: file.name, base64 };
  return file.name;
}
