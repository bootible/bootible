import { describe, expect, it } from "vitest";
import { cleanProgramName, lsofProgram, udpPortOwnerCommand } from "./port-owner";

describe("lsofProgram", () => {
  it("names the first program a Mac or Linux lists", () => {
    expect(lsofProgram("p812\ncSunshine\nf31\np900\ncother\nf4\n")).toBe("Sunshine");
    expect(lsofProgram("")).toBeNull();
  });
});

describe("udpPortOwnerCommand", () => {
  it("asks Windows which program holds the port, by whole number only", () => {
    const cmd = udpPortOwnerCommand(50474);
    expect(cmd).toContain("Get-NetUDPEndpoint -LocalPort 50474 ");
    expect(cmd).toContain("$p.Description");
    expect(udpPortOwnerCommand(50474.9)).toContain("-LocalPort 50474 ");
  });
});

describe("cleanProgramName", () => {
  it("takes the first line that says something", () => {
    expect(cleanProgramName("\r\nWorld of Warcraft\r\nsecond\r\n")).toBe("World of Warcraft");
  });

  it("is null when Windows printed nothing", () => {
    expect(cleanProgramName("")).toBeNull();
    expect(cleanProgramName(" \r\n ")).toBeNull();
  });

  it("drops control characters and keeps a long name short", () => {
    expect(cleanProgramName("Wow\u0007\u001b")).toBe("Wow");
    expect(cleanProgramName("x".repeat(200))).toHaveLength(60);
  });
});
