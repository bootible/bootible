import { describe, expect, it } from "vitest";
import { KNOWN_HANDHELDS, knownHandheld } from "./known-handhelds";

describe("knownHandheld", () => {
  it("names a handheld from its make and model, whatever the case", () => {
    expect(knownHandheld("Moorechip", "Retroid Pocket 6")?.name).toBe("Retroid Pocket 6");
    expect(knownHandheld(" moorechip ", "RETROID POCKET NOVA")?.name).toBe("Retroid Pocket Nova");
    expect(knownHandheld("AYANEO", "Pocket FIT")?.name).toBe("KONKR Pocket FIT");
    expect(knownHandheld("AYN", "Odin2 Portal")?.name).toBe("AYN Odin 2 Portal");
  });

  it("needs the make as well as the model", () => {
    expect(knownHandheld("Somebody Else", "Retroid Pocket 6")).toBeNull();
    expect(knownHandheld("", "Odin2")).toBeNull();
  });

  it("does not match part of a model", () => {
    expect(knownHandheld("AYN", "Odin2 Portal Pro")).toBeNull();
    expect(knownHandheld("Moorechip", "Retroid Pocket")).toBeNull();
  });

  it("returns null when nothing was reported", () => {
    expect(knownHandheld("", "")).toBeNull();
  });
});

describe("KNOWN_HANDHELDS", () => {
  it("has no two entries a device could match at once", () => {
    const keys = KNOWN_HANDHELDS.map((h) => `${h.make}/${h.model}`.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every entry a name, a make, a model and a chip", () => {
    for (const h of KNOWN_HANDHELDS) {
      for (const value of [h.name, h.make, h.model, h.chip]) expect(value.trim()).not.toBe("");
    }
  });
});
