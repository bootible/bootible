// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { MediaMethod, MediaWriteMethod } from "../components/MediaBuilder";
import { rog } from "../lib/rog-state";
import { deckMedia } from "./deck/media";
import { rogMedia } from "./rog/media";

const ctx = { report: () => {} };
/** The factory-image base (request.ts), whose media is the setup kit. */
const FACTORY_IMAGE_BASE = "full-rog";
const disk = { number: 4, name: "SanDisk Ultra", sizeGb: 28.7, letters: "", label: "" };

function host(hostOs: "windows" | "mac", api: Record<string, unknown> = {}): void {
  window.bootible = { hostOs, ...api } as unknown as typeof window.bootible;
}

const write = (methods: MediaMethod[], id: string): MediaWriteMethod => {
  const method = methods.find((m) => m.id === id && m.kind === "write");
  if (method?.kind !== "write") throw new Error(`No ${id} write method.`);
  return method;
};

afterEach(() => {
  rog.selectedBaseId = "";
});

describe("the Deck sticks on a Mac", () => {
  it("picks the setup-only stick by disk, since a Mac has no drive letters", async () => {
    const sent: unknown[] = [];
    host("mac", {
      writeDeckProvisionUsb: async (req: unknown) => {
        sent.push(req);
        return { started: true };
      },
    });
    const flow = write(deckMedia(), "usb").flow;
    expect(flow.mode).toBe("number");
    expect(flow.startMessage).toMatch(/your Mac's password/);
    await flow.start(disk, "4", false);
    expect(sent[0]).toMatchObject({ diskNumber: 4 });
  });

  it("keeps picking by drive letter on Windows", async () => {
    const sent: Array<Record<string, unknown>> = [];
    host("windows", {
      writeDeckProvisionUsb: async (req: Record<string, unknown>) => {
        sent.push(req);
        return { started: true };
      },
    });
    const flow = write(deckMedia(), "usb").flow;
    expect(flow.mode).toBe("letter");
    await flow.start({ ...disk, letters: "E:" }, "E", false);
    expect(sent[0]?.driveLetter).toBe("E");
    expect(sent[0]).not.toHaveProperty("diskNumber");
  });

  it("names the Mac's password prompt for the reimage", () => {
    host("mac");
    expect(write(deckMedia(), "reimage").flow.startMessage).toMatch(/your Mac's password/);
  });
});

describe("the Windows handheld on a Mac", () => {
  it("leaves out Run on device, which applies the setup to the Windows the app runs on", () => {
    host("mac");
    expect(rogMedia(ctx).map((m) => m.id)).not.toContain("device");
    host("windows");
    expect(rogMedia(ctx).map((m) => m.id)).toContain("device");
  });

  it("says why the Windows install USB can't be written from a Mac yet", () => {
    host("mac");
    expect(write(rogMedia(ctx), "usb").flow.blocked?.()).toMatch(
      /Windows install USB from a Mac isn't ready yet/,
    );
  });

  it("points the factory-image kit at Save kit, since the USB copy needs a drive letter", () => {
    rog.selectedBaseId = FACTORY_IMAGE_BASE;
    host("mac");
    expect(write(rogMedia(ctx), "usb").flow.blocked?.()).toMatch(/Use Save kit/);
    host("windows");
    expect(write(rogMedia(ctx), "usb").flow.blocked?.()).toBe("");
  });
});
