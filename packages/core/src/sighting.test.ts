import { describe, expect, it } from "vitest";
import { buildSighting, parseSighting } from "./sighting";

const ok = { make: "AYN", model: "AYN Thor", device: "thor", screens: ["1920x1080", "1080x1240"] };

describe("parseSighting", () => {
  it("accepts a valid body and normalises screens", () => {
    expect(parseSighting(ok)).toEqual({
      ok: true,
      sighting: {
        make: "AYN",
        model: "AYN Thor",
        device: "thor",
        screens: ["1080x1240", "1080x1920"],
      },
    });
  });

  it("defaults screens to an empty list", () => {
    expect(parseSighting({ make: "AYN", model: "Thor", device: "thor" })).toMatchObject({
      ok: true,
      sighting: { screens: [] },
    });
  });

  it("trims and collapses whitespace", () => {
    expect(parseSighting({ ...ok, make: "  AYN ", model: "AYN   Thor" })).toMatchObject({
      sighting: { make: "AYN", model: "AYN Thor" },
    });
  });

  it("keeps duplicate screens", () => {
    expect(parseSighting({ ...ok, screens: ["1080x1920", "1920x1080"] })).toMatchObject({
      sighting: { screens: ["1080x1920", "1080x1920"] },
    });
  });

  it.each([
    ["an extra key", { ...ok, serial: "AB12CD34" }],
    ["a missing field", { make: "AYN", model: "Thor" }],
    ["an empty field", { ...ok, device: "   " }],
    ["a non-string field", { ...ok, model: 7 }],
    ["65 characters", { ...ok, model: "x".repeat(65) }],
    ["a control character", { ...ok, make: "AY\nN" }],
    ["a C1 control character", { ...ok, make: "AY\u0085N" }],
    ["five screens", { ...ok, screens: Array(5).fill("1920x1080") }],
    ["a screen that is not a size", { ...ok, screens: ["big"] }],
    ["screens that is not a list", { ...ok, screens: "1920x1080" }],
    ["an array", [ok]],
    ["null", null],
  ])("rejects %s", (_name, body) => {
    expect(parseSighting(body).ok).toBe(false);
  });

  it.each([
    ["a zero-width space", "AY​N"],
    ["a bidi override", "AYN‮"],
    ["a lone surrogate", "\uD800"],
  ])("rejects %s in make, model and device", (_name, value) => {
    for (const field of ["make", "model", "device"]) {
      expect(parseSighting({ ...ok, [field]: value }).ok).toBe(false);
    }
  });

  it("accepts a character outside the basic plane", () => {
    expect(parseSighting({ ...ok, model: "Thor \u{1F3AE}" }).ok).toBe(true);
  });
});

describe("buildSighting", () => {
  it("builds from properties without screens when sendScreens is false", () => {
    const props = {
      "ro.product.manufacturer": "AYN",
      "ro.product.model": "AYN Thor",
      "ro.product.device": "thor",
      "ro.serialno": "AB12CD34",
    };
    expect(buildSighting(props, ["1080x1920"], { sendScreens: false })).toEqual({
      ok: true,
      sighting: { make: "AYN", model: "AYN Thor", device: "thor", screens: [] },
    });
  });

  it("includes screens when sendScreens is true", () => {
    const props = {
      "ro.product.manufacturer": "AYN",
      "ro.product.model": "AYN Thor",
      "ro.product.device": "thor",
    };
    expect(buildSighting(props, ["1920x1080"], { sendScreens: true })).toMatchObject({
      ok: true,
      sighting: { screens: ["1080x1920"] },
    });
  });

  it("says which property is missing", () => {
    const r = buildSighting({ "ro.product.manufacturer": "AYN", "ro.product.model": "Thor" }, [], {
      sendScreens: false,
    });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("device") });
  });
});
