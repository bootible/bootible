// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaMethod, MediaWriteMethod } from "../components/MediaBuilder";
import type { AsyncStatus } from "../components/StatusMessage";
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
  rog.usbState.isoId = "";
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

  it("writes the Windows install USB as on Windows, behind the Mac's password", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const writeUsb = async (req: Record<string, unknown>) => {
      sent.push(req);
      return { started: true };
    };
    rog.usbState.isoId = "win11-latest-en-gb";
    host("windows", { writeUsb });
    const onWindows = write(rogMedia(ctx), "usb").flow.blocked?.();
    host("mac", { writeUsb });
    const flow = write(rogMedia(ctx), "usb").flow;
    expect(flow.blocked?.()).toBe(onWindows);
    expect(flow.mode).toBe("number");
    expect(flow.startMessage).toMatch(/your Mac's password/);
    await flow.start(disk, "4", true);
    expect(sent[0]).toMatchObject({ diskNumber: 4, isoId: "win11-latest-en-gb" });
  });

  it("writes the factory-image kit to the whole drive, always erasing it", async () => {
    const sent: Array<Record<string, unknown>> = [];
    rog.selectedBaseId = FACTORY_IMAGE_BASE;
    host("mac", {
      writeStripKitUsb: async (req: Record<string, unknown>) => {
        sent.push(req);
        return { started: true };
      },
    });
    const flow = write(rogMedia(ctx), "usb").flow;
    expect(flow.mode).toBe("number");
    expect(flow.erase ?? "required").toBe("required");
    expect(flow.startMessage).toMatch(/your Mac's password/);
    expect(await flow.start(disk, "4", true)).toEqual({ started: true });
    expect(sent[0]).toMatchObject({ diskNumber: 4, expect: { name: "SanDisk Ultra" } });
  });

  it("shows what Sunshine still needs after a kit is saved, and opens its setup page", async () => {
    const said: AsyncStatus[] = [];
    const opened: string[] = [];
    rog.selectedBaseId = FACTORY_IMAGE_BASE;
    rog.sunshineHost = true;
    const page = { label: "Open Sunshine's setup page", url: "https://localhost:47990" };
    host("mac", {
      saveStripKitDisk: async () => ({ ok: true, path: "/Users/me/bootible-prep" }),
      installHostStreaming: async () => ({
        ok: true,
        output: "Sunshine (server): installed",
        next: { steps: ["Open Sunshine."], page },
      }),
      openPath: async (url: string) => {
        opened.push(url);
        return "";
      },
    });
    const kit = rogMedia({ report: (status) => status && said.push(status) }).find(
      (m) => m.id === "kit",
    );
    if (kit?.kind !== "action") throw new Error("No kit method.");
    await kit.run();
    await vi.waitFor(() => expect(said.at(-1)?.kind).toBe("success"));
    rog.sunshineHost = false;
    const last = said.at(-1);
    expect(last).toMatchObject({ steps: ["Open Sunshine."], actionLabel: page.label });
    if (last?.kind === "success") last.onAction?.();
    expect(opened).toEqual([page.url]);
  });

  it("keeps copying the kit by drive letter on Windows, where erasing is a choice", () => {
    rog.selectedBaseId = FACTORY_IMAGE_BASE;
    host("windows");
    const flow = write(rogMedia(ctx), "usb").flow;
    expect(flow.mode).toBe("letter");
    expect(flow.erase).toBe("optional");
  });
});
