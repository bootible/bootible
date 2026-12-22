/**
 * The registry's Android handhelds: every device in `registry/devices` whose
 * `os` is `android`. The app on a handheld may save a profile for one of these
 * and for no other device (see saveFromDevice in index.ts).
 *
 * The Worker cannot read the registry when it runs, so the list is written
 * here; `android-devices.test.ts` fails when the two differ.
 */
export const ANDROID_DEVICE_IDS: readonly string[] = ["ayn-thor"];
