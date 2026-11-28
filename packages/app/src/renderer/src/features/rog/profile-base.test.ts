import { describe, expect, it } from "vitest";
import { baseAfterProfileLoad } from "./profile-base";

const label = (id: string) => ({ raw: "Raw Windows", "full-rog": "Full ROG" })[id] ?? id;

describe("baseAfterProfileLoad", () => {
  it("keeps the base the user picked when the profile was saved for another", () => {
    expect(baseAfterProfileLoad("steam-bp", "full-rog", label)).toEqual({
      baseId: "steam-bp",
      note: "saved for Full ROG; kept steam-bp",
    });
  });

  it("takes the profile's base when none was picked yet", () => {
    expect(baseAfterProfileLoad("", "full-rog", label)).toEqual({ baseId: "full-rog" });
    expect(baseAfterProfileLoad("", undefined, label)).toEqual({ baseId: "" });
  });

  it("says nothing when the bases agree or the profile has none", () => {
    expect(baseAfterProfileLoad("raw", "raw", label)).toEqual({ baseId: "raw" });
    expect(baseAfterProfileLoad("raw", undefined, label)).toEqual({ baseId: "raw" });
  });
});
