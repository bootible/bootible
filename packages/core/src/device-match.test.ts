import { describe, expect, it } from "vitest";
import { matchModel, normaliseModel, normaliseResolution } from "./device-match";

const thor = { id: "ayn-thor", models: ["AYN Thor", "Thor"], resolutions: ["1920x1080"] };
const odin = { id: "ayn-odin2", models: ["AYN Odin2", "Odin2"], resolutions: ["1920x1080"] };
const duo = { id: "rp-duo", models: ["RP-Duo"], resolutions: ["1920x1080"] };
const ally = { id: "rog-ally", models: ["RC71L", "RC72LA"] };

describe("normalise helpers", () => {
  it("keeps only letters and digits, lowercased", () => {
    expect(normaliseModel(" RP-Duo ")).toBe("rpduo");
  });
  it("treats a portrait and a landscape size as the same panel", () => {
    expect(normaliseResolution("1080x1920")).toBe("1080x1920");
    expect(normaliseResolution("Physical size: 1920x1080")).toBe("1080x1920");
    expect(normaliseResolution("unknown")).toBeUndefined();
  });
});

describe("matchModel", () => {
  it("matches an exact alias in any case", () => {
    expect(matchModel([thor, odin], "ayn thor")).toBe("ayn-thor");
  });

  it("matches once punctuation and spaces are dropped", () => {
    expect(matchModel([duo, thor], "RP Duo")).toBe("rp-duo");
  });

  it("matches a model that contains an alias (a BIOS product name)", () => {
    expect(matchModel([ally], "ROG Ally RC71L_RC71L")).toBe("rog-ally");
  });

  it("prefers an exact match over a looser one", () => {
    const thorMax = { id: "ayn-thor-max", models: ["AYN Thor Max"] };
    expect(matchModel([thorMax, thor], "AYN Thor")).toBe("ayn-thor");
  });

  it("ignores short aliases in the contains stage", () => {
    const tiny = { id: "x", models: ["X1"] };
    expect(matchModel([tiny], "Pixel X1 Pro")).toBeNull();
  });

  it("matches nothing when two candidates claim the model and resolution can't separate them", () => {
    const twin = { id: "twin", models: ["Thor"], resolutions: ["1920x1080"] };
    expect(matchModel([thor, twin], "Thor", "1080x1920")).toBeNull();
    expect(matchModel([thor, twin], "Thor")).toBeNull();
  });

  it("lets resolution settle two candidates for the same model", () => {
    const small = { id: "small", models: ["Thor"], resolutions: ["1280x720"] };
    expect(matchModel([thor, small], "Thor", "720x1280")).toBe("small");
  });

  it("matches nothing for an empty or unknown model", () => {
    expect(matchModel([thor], "")).toBeNull();
    expect(matchModel([thor, odin], "Pixel 7")).toBeNull();
  });
});
