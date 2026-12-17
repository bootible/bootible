// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { MediaMethod, MediaWriteMethod } from "../components/MediaBuilder";
import { rog } from "../lib/rog-state";
import { deckMedia } from "./deck/media";
import { rogMedia } from "./rog/media";

const ctx = { report: () => {} };
/** The factory-image base (request.ts), whose media is the setup kit. */
const FACTORY_IMAGE_BASE = "full-rog";
/** Linux numbers a disk by its sequence number, which keeps counting up past 99. */
const disk = { number: 214, name: "SanDisk Ultra Fit", sizeGb: 119.2, letters: "", label: "" };

function host(hostOs: "windows" | "linux", api: Record<string, unknown> = {}): void {
  window.bootible = { hostOs, ...api } as unknown as typeof window.bootible;
}

const write = (methods: MediaMethod[], id: string): MediaWriteMethod => {
  const method = methods.find((m) => m.id === id && m.kind === "write");
  if (method?.kind !== "write") throw new Error(`No ${id} write method.`);
  return method;
};

afterEach(() => {
  rog.selectedBaseId = "";
  rog.usbState.isoId = "";
});

describe("the Deck sticks on Linux", () => {
  it("picks the setup-only stick by disk, since Linux has no drive letters", async () => {
    const sent: unknown[] = [];
    const ejected: number[] = [];
    host("linux", {
      writeDeckProvisionUsb: async (req: unknown) => {
        sent.push(req);
        return { started: true };
      },
      ejectUsbDisk: async (n: number) => {
        ejected.push(n);
        return { ok: true };
      },
    });
    const flow = write(deckMedia(), "usb").flow;
    expect(flow.mode).toBe("number");
    expect(flow.startMessage).toMatch(/tells you when it needs your password/);
    await flow.start(disk, "", false);
    expect(sent[0]).toMatchObject({ diskNumber: 214 });
    await flow.eject?.(disk, "");
    expect(ejected).toEqual([214]);
  });

  it("says when the password is asked for on the reimage", () => {
    host("linux");
    expect(write(deckMedia(), "reimage").flow.startMessage).toMatch(
      /tells you when it needs your password/,
    );
  });
});

describe("the Windows handheld on Linux", () => {
  it("leaves out Run on device, which applies the setup to the Windows the app runs on", () => {
    host("linux");
    expect(rogMedia(ctx).map((m) => m.id)).not.toContain("device");
  });

  it("writes the Windows install USB to the whole drive", async () => {
    const sent: unknown[] = [];
    rog.usbState.isoId = "win11-latest-en-gb";
    host("linux", {
      writeUsb: async (req: unknown) => {
        sent.push(req);
        return { started: true };
      },
    });
    const flow = write(rogMedia(ctx), "usb").flow;
    expect(flow.blocked?.()).not.toMatch(/Linux/);
    expect(flow.startMessage).toMatch(/tells you when it needs your password/);
    await flow.start(disk, "", false);
    expect(sent[0]).toMatchObject({ diskNumber: 214, isoId: "win11-latest-en-gb" });
  });

  it("writes the factory-image kit to the whole drive", async () => {
    const sent: unknown[] = [];
    rog.selectedBaseId = FACTORY_IMAGE_BASE;
    host("linux", {
      writeStripKitUsb: async (req: unknown) => {
        sent.push(req);
        return { started: true };
      },
    });
    const flow = write(rogMedia(ctx), "usb").flow;
    expect(flow.mode).toBe("number");
    expect(flow.startMessage).toMatch(/tells you when it needs your password/);
    await flow.start(disk, "214", true);
    expect(sent[0]).toMatchObject({ diskNumber: 214 });
  });
});
