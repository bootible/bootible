// electron-builder's "portable" exe is a launcher: on every start it deletes its
// folder in Temp, unpacks the whole app there, runs it, and deletes the folder
// again when that copy exits. It never asks whether the app is already running
// from that folder. Seen on a real PC: starting the exe a second time deleted
// the open copy's files (the USB writer scripts among them) and took ten
// seconds to bring the window forward.
//
// electron-builder takes no custom script or include for a portable target, so
// the build adds this check to its launcher script (scripts/patch-portable-launcher.mts).

/** Where the check goes: straight before the launcher first deletes the folder. */
const BEFORE = "  RMDir /r $INSTDIR\n  SetOutPath $INSTDIR\n";

/**
 * The app's exe cannot be opened for writing while it runs. When it can't, a
 * copy is open: start that same exe, which hands over to the open copy and
 * exits (the app allows one copy), and leave without touching the folder.
 */
export const OPEN_COPY_CHECK = `  # bootible: an open copy keeps its files; hand over to it and leave.
  IfFileExists "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" 0 bootible_unpack
  ClearErrors
  FileOpen $0 "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" a
  IfErrors 0 bootible_closed
  \${StdUtils.GetAllParameters} $R0 0
  Exec '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" $R0'
  Quit
  bootible_closed:
  FileClose $0
  bootible_unpack:
`;

/** The launcher script with the open-copy check added. Throws when the script
 *  is not the one this was written for, so a build cannot ship without it. */
export function patchPortableLauncher(script: string): string {
  if (script.includes(OPEN_COPY_CHECK)) return script;
  const at = script.indexOf(BEFORE);
  if (at === -1 || script.indexOf(BEFORE, at + 1) !== -1) {
    throw new Error(
      "The portable launcher script is not the one the open-copy check was written for. electron-builder may have changed it: read templates/nsis/portable.nsi and update src/packaging/portable-launcher.ts.",
    );
  }
  return script.slice(0, at) + OPEN_COPY_CHECK + script.slice(at);
}
