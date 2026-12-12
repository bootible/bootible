import { suggestWindowsAccountName, windowsComputerName } from "@bootible/core/browser";
import { type DeviceAdapter, registerAdapter } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { surface } from "../../lib/surface";
import { sendToHandheld } from "../../web/code";
import { windowsDownload } from "../../web/download";
import { prepareRogAccess, rogAccess, rogAccessSummary } from "./access";
import {
  prepareRogConfigure,
  rogConfigure,
  rogConfigureIncomplete,
  rogConfigureSummary,
} from "./configure";
import { rogMedia, rogMediaBlockers } from "./media";
import { rogPickers } from "./pickers";
import { isCleanInstall } from "./request";

/**
 * The Windows handheld adapter: it binds the shared wizard screens to the
 * Windows setup state (lib/rog-state) and declares what such a device can do.
 * Everything a Windows device shows on configure, access and media comes from
 * here as capability bindings; no screen knows it is looking at Windows.
 */
/** On bootible.dev the last step makes a file, not media. */
const WEB_STEPS = { media: { label: "Download", title: "Download your script" } };

const windowsAdapter: DeviceAdapter = {
  get home() {
    return surface.web
      ? { flow: "tune, debloat, install your apps", firstStep: "choose what the script does" }
      : { flow: "wipe, install, configure", firstStep: "pick your base" };
  },
  get copy() {
    return surface.web
      ? {
          configure:
            "Choose what the script does to the Windows already on your handheld, then add apps and emulators.",
          access: "Name it and choose how you'll reach it.",
          media: "Check the list, then download your script.",
        }
      : {
          configure:
            "Pick a base, then untick anything you don't want and add apps, emulators and extras.",
          access: "Name it, choose how it signs in and how you'll reach it.",
          media: "Choose how to apply your setup.",
        };
  },
  get steps() {
    return surface.web ? WEB_STEPS : undefined;
  },
  prepareConfigure: prepareRogConfigure,
  configure: rogConfigure,
  configureIncomplete: rogConfigureIncomplete,
  prepareAccess: prepareRogAccess,
  access: rogAccess,
  media: (ctx) => (surface.web ? [windowsDownload(), sendToHandheld()] : rogMedia(ctx)),
  mediaBlockers: rogMediaBlockers,
  pickers: () => rogPickers,
  summary: (step) =>
    step === "configure" ? rogConfigureSummary() : step === "access" ? rogAccessSummary() : [],
  reach: () => {
    // bootible only knows the account name when it creates the account: a
    // clean install with a local account. A Microsoft sign-in, or the account
    // already on a restored factory image, was named by Windows.
    const ours = isCleanInstall() && rog.accountMode === "local";
    return {
      user: ours ? rog.acctUser.trim() : "",
      address: rog.staticIp?.ip || windowsComputerName(rog.hostname),
      userPlaceholder: "the Windows account name",
      userSource: ours
        ? undefined
        : {
            label: "Microsoft account email",
            help: "If the device signs in with a Microsoft account, enter its email and bootible fills in the account name Windows makes from it. The email is not saved or sent anywhere.",
            placeholder: "name@example.com",
            value: rog.msEmail,
            set: (value) => {
              rog.msEmail = value;
            },
            suggest: suggestWindowsAccountName,
          },
    };
  },
};

registerAdapter("windows", windowsAdapter);
