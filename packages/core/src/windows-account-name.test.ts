import { describe, expect, it } from "vitest";
import {
  windowsMsaUsernameCandidate as predict,
  suggestWindowsAccountName,
} from "./windows-account-name";

// The 179 comparisons from docs/v2/research-windows-msa-username.md, which were
// run against Windows 11's own naming routine, and its three wrapper checks.
describe("windowsMsaUsernameCandidate", () => {
  let compared = 0;
  const check = (input: string, expected: string): void => {
    expect(predict(input), JSON.stringify(input)).toBe(expected);
    compared++;
  };

  it("skips the same characters Windows does (U+0001 to U+007E, one at a time)", () => {
    const skippedPrintable = new Set([
      32, 34, 42, 43, 44, 46, 47, 58, 59, 60, 61, 62, 63, 91, 92, 93, 124,
    ]);
    for (let n = 1; n <= 126; n++) {
      if (n === 64) continue; // "@" is the delimiter
      const ch = String.fromCharCode(n);
      const expected = n < 32 || skippedPrintable.has(n) ? "abcde" : `ab${ch}cd`;
      check(`ab${ch}cdef@example.test`, expected);
    }
    expect(compared).toBe(125);
  });

  it("keeps the order of its steps, the case, digits and UTF-16 units", () => {
    for (const [email, expected] of [
      ["doc.johnson@example.test", "docjo"],
      ["doc_johnson@example.test", "doc_j"],
      ["doc-johnson@example.test", "doc-j"],
      ["doc+johnson@example.test", "docjo"],
      ["o'brien@example.test", "o'bri"],
      ["DOC.Johnson@example.test", "DOCJo"],
      ["ab@example.test", "ab"],
      ["éclair@example.test", "éclai"],
      // A lone high surrogate at the five-unit boundary, as Windows leaves it.
      ["abcd😀z@example.test", "abcd\ud83d"],
      ["abcd3@example.test", "abcd3"],
    ] as const) {
      check(email, expected);
    }
    expect(compared).toBe(135);
  });

  it("handles the reserved device names, bare and followed by a dot", () => {
    for (const [local, bare, dotted] of [
      ["AUX", "AUX_", "AUX_u"],
      ["CON", "CON_", "CON_u"],
      ["NUL", "NUL_", "NULus"],
      ["PRN", "PRN_", "PRN_u"],
      ["COM1", "COM1_", "COM1_"],
      ["COM2", "COM2_", "COM2_"],
      ["COM3", "COM3_", "COM3_"],
      ["COM4", "COM4_", "COM4_"],
      ["COM5", "COM5_", "COM5_"],
      ["COM6", "COM6_", "COM6_"],
      ["COM7", "COM7_", "COM7_"],
      ["COM8", "COM8_", "COM8_"],
      ["COM9", "COM9_", "COM9_"],
      ["LPT1", "LPT1_", "LPT1_"],
      ["LPT2", "LPT2_", "LPT2_"],
      ["LPT3", "LPT3_", "LPT3_"],
      ["LPT4", "LPT4_", "LPT4_"],
      ["LPT5", "LPT5_", "LPT5_"],
      ["LPT6", "LPT6_", "LPT6_"],
      ["LPT7", "LPT7_", "LPT7_"],
      ["LPT8", "LPT8_", "LPT8_"],
      ["LPT9", "LPT9_", "LPT9_"],
    ] as const) {
      check(`${local}@example.test`, bare);
      check(`${local}.user@example.test`, dotted);
    }
    expect(compared).toBe(179);
  });

  it("gives null when nothing survives, and refuses text that is not an email", () => {
    expect(predict("++@example.test")).toBeNull();
    expect(() => predict("@example.test")).toThrow(RangeError);
    expect(() => predict("")).toThrow(RangeError);
  });
});

describe("suggestWindowsAccountName", () => {
  it("suggests once the text is an email address", () => {
    expect(suggestWindowsAccountName("  doc.johnson@live.com ")).toBe("docjo");
  });

  it("says nothing while the email is still being typed", () => {
    for (const typed of ["", "doc", "doc.johnson", "doc.johnson@", "@live.com"]) {
      expect(suggestWindowsAccountName(typed), typed).toBeNull();
    }
  });

  it("says nothing when Windows would make up the name", () => {
    expect(suggestWindowsAccountName("++@example.test")).toBeNull();
  });
});
