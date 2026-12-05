import { windowsComputerName } from "@bootible/core/browser";
import { type DeviceAdapter, registerAdapter } from "../../lib/device-adapter";
import { rog } from "../../lib/rog-state";
import { prepareRogAccess, rogAccess, rogAccessSummary } from "./access";
import {
  prepareRogConfigure,
  rogConfigure,
  rogConfigureIncomplete,
  rogConfigureSummary,
} from "./configure";
import { rogMedia, rogMediaBlockers } from "./media";
import { rogPickers } from "./pickers";

/**
 * The Windows handheld adapter: it binds the shared wizard screens to the
 * Windows setup state (lib/rog-state) and declares what such a device can do.
 * Everything a Windows device shows on configure, access and media comes from
 * here as capability bindings; no screen knows it is looking at Windows.
 */
const windowsAdapter: DeviceAdapter = {
  home: { flow: "wipe, install, configure", firstStep: "pick your base" },
  copy: {
    configure:
      "Pick a base, then untick anything you don't want and add apps, emulators and extras.",
    access: "Name it, choose how it signs in and how you'll reach it.",
    media: "Choose how to apply your setup.",
  },
  prepareConfigure: prepareRogConfigure,
  configure: rogConfigure,
  configureIncomplete: rogConfigureIncomplete,
  prepareAccess: prepareRogAccess,
  access: rogAccess,
  media: rogMedia,
  mediaBlockers: rogMediaBlockers,
  pickers: () => rogPickers,
  summary: (step) =>
    step === "configure" ? rogConfigureSummary() : step === "access" ? rogAccessSummary() : [],
  reach: () => ({
    user: rog.accountMode === "local" ? rog.acctUser.trim() : "",
    address: rog.staticIp?.ip || windowsComputerName(rog.hostname),
    userPlaceholder: "the Windows account name",
  }),
};

registerAdapter("windows", windowsAdapter);
