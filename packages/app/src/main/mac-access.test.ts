import { describe, expect, it } from "vitest";
import { MAC_FULL_DISK_ACCESS } from "./errors";
import { fullDiskAccess, fullDiskAccessRefusal } from "./mac-access";

const failing = (code: string) => (): void => {
  throw Object.assign(new Error(code), { code });
};

describe("fullDiskAccess", () => {
  it("is granted when the privacy database opens", () => {
    expect(fullDiskAccess(() => {})).toBe("granted");
  });

  it("is missing when macOS refuses to open it", () => {
    expect(fullDiskAccess(failing("EPERM"))).toBe("missing");
    expect(fullDiskAccess(failing("EACCES"))).toBe("missing");
  });

  it("is unknown, not missing, when there is nothing to test against", () => {
    expect(fullDiskAccess(failing("ENOENT"))).toBe("unknown");
  });
});

describe("fullDiskAccessRefusal", () => {
  it("stops a write without access and links to the settings page", () => {
    const refusal = fullDiskAccessRefusal("missing");
    expect(refusal?.message).toMatch(/^bootible needs Full Disk Access/);
    expect(refusal?.message).toMatch(/nothing was written/);
    expect(refusal?.link).toEqual(MAC_FULL_DISK_ACCESS);
  });

  it("lets the write go ahead when access is granted or can't be told", () => {
    expect(fullDiskAccessRefusal("granted")).toBeNull();
    expect(fullDiskAccessRefusal("unknown")).toBeNull();
  });
});
