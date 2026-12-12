// @vitest-environment jsdom
import type { DeviceEntry } from "@bootible/core";
import { DEFAULT_DECK_CONFIG } from "@bootible/core/browser";
import { beforeEach, describe, expect, it } from "vitest";
import { deckState } from "../features/deck/config";
import { currentAdapter } from "../lib/device-adapter";
import { session } from "../lib/session";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { sendChoices, sendToHandheld, useCode } from "./code";
import { deckDownload } from "./download";
import { setWebRegistry } from "./registry";
import {
  chooseWallpaper,
  isWallpaperBase64,
  MAX_WALLPAPER_BYTES,
  setWebWallpaper,
  toBase64,
  WallpaperError,
  wallpaperBytes,
  webWallpaper,
} from "./wallpaper";
import "../features/deck/adapter";
import "../features/rog/adapter";

// The Desktop Mode wallpaper on bootible.dev (Gavin, 12 Dec 2026): carried
// inside the downloaded script, and uploaded only by "Send to my handheld".

const registry: DeviceEntry[] = [
  {
    id: "rog-ally",
    name: "ROG Ally",
    os: "windows",
    provisioning_models: ["on-device"],
    detect: { manufacturer: "ASUSTeK", models: ["RC71L"] },
  },
  { id: "steamdeck", name: "Steam Deck", os: "steamos", provisioning_models: ["host-media-prep"] },
];

function jpeg(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  for (let at = 4; at < size; at += 1) bytes[at] = (at * 31) % 256;
  return bytes;
}
const PICTURE = jpeg(900);
const photo = (name = "holiday.png") => new File([new Uint8Array([1, 2, 3])], name);

const saved: { name: string; text: string }[] = [];

function pick(id: string, os: string): void {
  session.deviceId = id;
  session.deviceName = id === "steamdeck" ? "Steam Deck" : "ROG Ally";
  session.deviceOs = os;
}

/** bootible's short code routes, kept in memory. */
function fakeApi() {
  const calls: { url: string; body: unknown }[] = [];
  let kept: { choices: string; picture?: Uint8Array<ArrayBuffer> } | undefined;
  let pictureStatus = 200;
  const get = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body });
    if (url.endsWith("/api/setups")) {
      if (init.body instanceof FormData) {
        const file = init.body.get("wallpaper") as File;
        kept = {
          choices: init.body.get("choices") as string,
          picture: new Uint8Array(await file.arrayBuffer()),
        };
      } else kept = { choices: String(init.body) };
      return Response.json({ code: "7KQ2MX", expiresAt: Date.UTC(2026, 11, 19) });
    }
    if (!kept) return Response.json({ error: "gone" }, { status: 404 });
    if (url.endsWith("/api/setups/read"))
      return Response.json({
        ...JSON.parse(kept.choices),
        ...(kept.picture ? { wallpaper: true } : {}),
      });
    if (pictureStatus !== 200) return new Response("{}", { status: pictureStatus });
    return new Response(kept.picture, { headers: { "Content-Type": "image/jpeg" } });
  }) as unknown as typeof fetch;
  return {
    get,
    calls,
    kept: () => kept,
    pictureAnswers: (status: number) => {
      pictureStatus = status;
    },
  };
}

beforeEach(() => {
  surface.web = true;
  setWebRegistry(registry);
  window.bootible = createWebBridge(registry);
  session.deviceId = "";
  session.deviceName = "";
  session.deviceOs = "";
  session.pickerKind = "";
  for (const key of Object.keys(deckState)) Reflect.deleteProperty(deckState, key);
  Object.assign(deckState, structuredClone(DEFAULT_DECK_CONFIG));
  setWebWallpaper(undefined);
  saved.length = 0;
  // jsdom has no blob addresses; the download reads the blob it is handed.
  URL.createObjectURL = (blob: Blob) => {
    void blob.text().then((text) => saved.push({ name: "", text }));
    return "blob:test";
  };
  URL.revokeObjectURL = () => {};
});

describe("choosing a wallpaper on the web", () => {
  it("keeps the redrawn picture and shows the chosen file's name", async () => {
    const name = await chooseWallpaper(
      async () => photo(),
      async () => PICTURE,
    );
    expect(name).toBe("holiday.png");
    expect(webWallpaper()?.name).toBe("holiday.png");
    expect(wallpaperBytes(webWallpaper()?.base64 ?? "")).toEqual(PICTURE);
  });

  it("changes nothing when the chooser is closed", async () => {
    setWebWallpaper({ name: "before.jpg", base64: toBase64(PICTURE) });
    expect(
      await chooseWallpaper(
        async () => null,
        async () => PICTURE,
      ),
    ).toBeNull();
    expect(webWallpaper()?.name).toBe("before.jpg");
  });

  it("says why a file can't be used, and keeps what was chosen before", async () => {
    setWebWallpaper({ name: "before.jpg", base64: toBase64(PICTURE) });
    const unreadable = chooseWallpaper(
      async () => photo("notes.txt"),
      async () => {
        throw new WallpaperError("That file isn't a picture this browser can read.");
      },
    );
    await expect(unreadable).rejects.toThrow("isn't a picture");
    await expect(
      chooseWallpaper(
        async () => photo(),
        async () => jpeg(MAX_WALLPAPER_BYTES + 1),
      ),
    ).rejects.toThrow("too big");
    await expect(
      chooseWallpaper(
        async () => photo(),
        async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      ),
    ).rejects.toThrow("isn't a picture");
    expect(webWallpaper()?.name).toBe("before.jpg");
  });

  it("knows a JPEG in base64 from anything else", () => {
    expect(isWallpaperBase64(toBase64(PICTURE))).toBe(true);
    expect(isWallpaperBase64(toBase64(jpeg(MAX_WALLPAPER_BYTES)))).toBe(true);
    expect(isWallpaperBase64(toBase64(jpeg(MAX_WALLPAPER_BYTES + 3)))).toBe(false);
    expect(isWallpaperBase64(toBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47])))).toBe(false);
    expect(isWallpaperBase64("/9j/ not base64")).toBe(false);
    expect(isWallpaperBase64(true)).toBe(false);
  });

  it("is offered for a Steam Deck, with a line saying where the picture goes", () => {
    pick("steamdeck", "steamos");
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const adapter = currentAdapter();
    const images = adapter?.configure().images ?? adapter?.access?.().images;
    expect(images?.items.map((i) => [i.label, i.path])).toEqual([
      ["Choose Desktop Mode wallpaper…", "holiday.png"],
    ]);
    expect(images?.note).toContain("uploads nothing");
  });
});

describe("a downloaded Deck script", () => {
  it("carries the chosen picture inside it", async () => {
    pick("steamdeck", "steamos");
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const method = deckDownload();
    expect(method.guide?.().textContent).toContain("Your Desktop Mode wallpaper");
    expect((await method.run()).kind).toBe("done");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const text = saved[0]?.text ?? "";
    expect(text.replace(/\n/g, "")).toContain(toBase64(PICTURE));
    expect(text).not.toContain("holiday");
  });

  it("has no wallpaper step when none was chosen", async () => {
    pick("steamdeck", "steamos");
    expect((await deckDownload().run()).kind).toBe("done");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saved[0]?.text).not.toContain("wallpaper");
  });
});

describe("Send to my handheld, with a wallpaper", () => {
  it("uploads the picture beside the choices, and says so first", async () => {
    pick("steamdeck", "steamos");
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const api = fakeApi();
    expect(sendToHandheld(api.get).intro).toContain("Your wallpaper picture is uploaded");

    await sendChoices(api.get);
    expect(api.calls[0]?.body).toBeInstanceOf(FormData);
    expect(api.kept()?.picture).toEqual(PICTURE);
    expect(api.kept()?.choices).not.toContain("holiday");
    expect(JSON.parse(api.kept()?.choices ?? "{}").wallpaper).toBeUndefined();
  });

  it("sends choices alone, as before, when there is no picture", async () => {
    pick("steamdeck", "steamos");
    const api = fakeApi();
    expect(sendToHandheld(api.get).intro).not.toContain("uploaded");
    await sendChoices(api.get);
    expect(typeof api.calls[0]?.body).toBe("string");
  });

  it("never sends a Deck's picture with a Windows handheld's choices", async () => {
    pick("rog-ally", "windows");
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const api = fakeApi();
    expect(sendToHandheld(api.get).intro).not.toContain("uploaded");
    await sendChoices(api.get);
    expect(typeof api.calls[0]?.body).toBe("string");
  });

  it("arrives on the handheld with the choices, ready for the script", async () => {
    pick("steamdeck", "steamos");
    deckState.hostname = "couch";
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const api = fakeApi();
    const { code } = await sendChoices(api.get);
    setWebWallpaper(undefined);
    deckState.hostname = undefined;

    await useCode(code, api.get);
    expect(deckState.hostname).toBe("couch");
    expect(wallpaperBytes(webWallpaper()?.base64 ?? "")).toEqual(PICTURE);
  });

  it("drops a picture left on the page when the code has none", async () => {
    pick("steamdeck", "steamos");
    const api = fakeApi();
    const { code } = await sendChoices(api.get);
    setWebWallpaper({ name: "old.jpg", base64: toBase64(PICTURE) });
    await useCode(code, api.get);
    expect(webWallpaper()).toBeUndefined();
  });

  it("loads nothing when the picture doesn't arrive, so Try again starts clean", async () => {
    pick("steamdeck", "steamos");
    deckState.hostname = "couch";
    setWebWallpaper({ name: "holiday.png", base64: toBase64(PICTURE) });
    const api = fakeApi();
    const { code } = await sendChoices(api.get);
    setWebWallpaper(undefined);
    deckState.hostname = undefined;
    session.deviceId = "";

    api.pictureAnswers(500);
    await expect(useCode(code, api.get)).rejects.toThrow("Something went wrong");
    expect(session.deviceId).toBe("");
    expect(deckState.hostname).toBeUndefined();
    expect(webWallpaper()).toBeUndefined();
  });
});
