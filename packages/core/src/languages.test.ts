import { describe, expect, it } from "vitest";
import {
  DEFAULT_DISPLAY_LANGUAGE_ID,
  DEFAULT_KEYBOARD_REGION_ID,
  DISPLAY_LANGUAGES,
  defaultDisplayLanguage,
  defaultKeyboardRegion,
  displayLanguageById,
  KEYBOARD_REGIONS,
  keyboardRegionById,
} from "./languages";

describe("display language catalog", () => {
  it("couples every download language to a non-empty UI tag (the no-mismatch guarantee)", () => {
    for (const lang of DISPLAY_LANGUAGES) {
      expect(lang.fidoLang.length).toBeGreaterThan(0);
      expect(lang.uiLanguage).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
    }
  });

  it("uses unique ids", () => {
    expect(new Set(DISPLAY_LANGUAGES.map((l) => l.id)).size).toBe(DISPLAY_LANGUAGES.length);
  });

  it("keeps Microsoft's English labelling exact (English=en-US, English (United Kingdom)=en-GB)", () => {
    expect(displayLanguageById("en-us")).toMatchObject({
      fidoLang: "English",
      uiLanguage: "en-US",
    });
    expect(displayLanguageById("en-intl")).toMatchObject({
      fidoLang: "English (United Kingdom)",
      uiLanguage: "en-GB",
    });
  });

  // `Fido.ps1 -Win 11 -Rel Latest -Ed "Home/Pro" -Lang List` for 26H2, verbatim.
  // Refresh this when Microsoft ships a new release and renames a language.
  const FIDO_26H2 = [
    "Arabic",
    "Brazilian Portuguese",
    "Bulgarian",
    "Chinese (Simplified)",
    "Chinese (Traditional)",
    "Croatian",
    "Czech",
    "Danish",
    "Dutch",
    "English",
    "English (United Kingdom)",
    "Estonian",
    "Finnish",
    "French",
    "French Canadian",
    "German",
    "Greek",
    "Hebrew",
    "Hungarian",
    "Italian",
    "Japanese",
    "Korean",
    "Latvian",
    "Lithuanian",
    "Norwegian",
    "Polish",
    "Portuguese",
    "Romanian",
    "Russian",
    "Serbian Latin",
    "Slovak",
    "Slovenian",
    "Spanish",
    "Spanish (Mexico)",
    "Swedish",
    "Thai",
    "Turkish",
    "Ukrainian",
  ];

  it("names each download language exactly as Microsoft lists it", () => {
    for (const lang of DISPLAY_LANGUAGES) expect(FIDO_26H2, lang.id).toContain(lang.fidoLang);
  });

  it("picks the same language Fido will, matching the whole name (Portuguese is not Brazilian)", () => {
    // prepare-usb.ps1 passes -Lang "^<name>$"; Fido escapes ( ) and takes the first match.
    for (const lang of DISPLAY_LANGUAGES) {
      const re = new RegExp(`^${lang.fidoLang.replace(/\(/g, "\\(").replace(/\)/g, "\\)")}$`);
      expect(
        FIDO_26H2.find((n) => re.test(n)),
        lang.id,
      ).toBe(lang.fidoLang);
    }
  });

  it("resolves a present default", () => {
    expect(defaultDisplayLanguage().id).toBe(DEFAULT_DISPLAY_LANGUAGE_ID);
    expect(displayLanguageById("nope")).toBeUndefined();
  });
});

describe("keyboard/region catalog", () => {
  it("gives every region a Windows time zone", () => {
    for (const region of KEYBOARD_REGIONS) expect(region.timeZone).toMatch(/ Standard Time$/);
    expect(keyboardRegionById("en-GB")?.timeZone).toBe("GMT Standard Time");
  });

  it("gives every region a BCP-47 locale", () => {
    for (const region of KEYBOARD_REGIONS) {
      expect(region.locale).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
    }
  });

  it("uses unique ids and resolves a present default (New Zealand)", () => {
    expect(new Set(KEYBOARD_REGIONS.map((r) => r.id)).size).toBe(KEYBOARD_REGIONS.length);
    expect(defaultKeyboardRegion().id).toBe(DEFAULT_KEYBOARD_REGION_ID);
    expect(keyboardRegionById("en-NZ")?.locale).toBe("en-NZ");
  });
});
