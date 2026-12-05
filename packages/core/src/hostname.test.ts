import { describe, expect, it } from "vitest";
import { windowsComputerName } from "./hostname";

describe("windowsComputerName", () => {
  it("keeps a short valid name as typed", () => {
    expect(windowsComputerName("ally-x")).toBe("ally-x");
  });

  it("cuts a long name to 15 characters", () => {
    expect(windowsComputerName("living-room-handheld")).toBe("living-room-han");
  });

  it("replaces what Windows won't accept and trims hyphens", () => {
    expect(windowsComputerName("  my handheld!  ")).toBe("my-handheld");
    expect(windowsComputerName("a__b")).toBe("a-b");
  });

  it("is empty when nothing usable was typed", () => {
    expect(windowsComputerName(undefined)).toBe("");
    expect(windowsComputerName("!!!")).toBe("");
  });
});
