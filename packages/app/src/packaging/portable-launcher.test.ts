import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPEN_COPY_CHECK, patchPortableLauncher } from "./portable-launcher";

// The launcher script electron-builder ships, as installed. A build on this
// machine may already have patched it, so the check is taken back out first.
const stock = readFileSync(
  join(
    dirname(createRequire(import.meta.url).resolve("app-builder-lib/package.json")),
    "templates",
    "nsis",
    "portable.nsi",
  ),
  "utf8",
).replace(OPEN_COPY_CHECK, "");

describe("patchPortableLauncher", () => {
  const patched = patchPortableLauncher(stock);

  // Seen on a real PC: a second launch deleted the open copy's files, the USB
  // writer scripts among them, and took ten seconds to bring the window forward.
  it("checks for an open copy before the folder is deleted", () => {
    const check = patched.indexOf('FileOpen $0 "$INSTDIR\\${APP_EXECUTABLE_FILENAME}" a');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(patched.indexOf("RMDir /r $INSTDIR"));
    // The folder is known by then.
    expect(check).toBeGreaterThan(patched.indexOf('StrCpy $INSTDIR "$TEMP\\${UNPACK_DIR_NAME}"'));
  });

  it("hands over to the open copy and leaves without touching its files", () => {
    expect(OPEN_COPY_CHECK).toContain("${StdUtils.GetAllParameters} $R0 0");
    expect(OPEN_COPY_CHECK).toMatch(
      /Exec '"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}" \$R0'\s+Quit/,
    );
    // A copy left behind by a crash is not running: it is closed and replaced.
    expect(OPEN_COPY_CHECK).toContain("FileClose $0");
  });

  it("changes nothing else in the launcher", () => {
    expect(stock).not.toContain("FileOpen");
    expect(patched.replace(OPEN_COPY_CHECK, "")).toBe(stock);
  });

  it("is safe to apply twice", () => {
    expect(patchPortableLauncher(patched)).toBe(patched);
  });

  it("refuses a launcher it does not recognise, so a build cannot ship unpatched", () => {
    expect(() => patchPortableLauncher("Section\n  File /r app\nSectionEnd\n")).toThrow(
      /portable launcher/,
    );
  });
});
