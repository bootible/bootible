import { afterEach, describe, expect, it, vi } from "vitest";
import { fullDiskAccessRefusal } from "./mac-access";
import { listMacUsbDisks } from "./mac-disks";
import { confirmTarget } from "./usb";

vi.mock("electron", () => ({ app: { getPath: () => "", isPackaged: false } }));
vi.mock("./mac-access", () => ({ fullDiskAccessRefusal: vi.fn() }));
vi.mock("./mac-disks", () => ({ ejectMacDisk: vi.fn(), listMacUsbDisks: vi.fn() }));

const stick = { number: 8, name: "Flash Drive", sizeGb: 119.5, letters: "", label: "BOOTIBLE" };
const refusal = { message: "bootible needs Full Disk Access" };

const platform = process.platform;
const on = (value: NodeJS.Platform) => Object.defineProperty(process, "platform", { value });

afterEach(() => {
  on(platform);
  vi.clearAllMocks();
});

describe("confirmTarget on a Mac", () => {
  it("refuses a write without Full Disk Access before it looks at the drive", async () => {
    on("darwin");
    vi.mocked(fullDiskAccessRefusal).mockReturnValue(refusal);
    expect(await confirmTarget({ number: 8 }, stick)).toEqual({ ok: false, error: refusal });
    expect(listMacUsbDisks).not.toHaveBeenCalled();
  });

  it("confirms the drive once bootible has access", async () => {
    on("darwin");
    vi.mocked(fullDiskAccessRefusal).mockReturnValue(null);
    vi.mocked(listMacUsbDisks).mockResolvedValue([stick]);
    expect(await confirmTarget({ number: 8 }, stick)).toEqual({ ok: true, disk: stick });
  });
});
