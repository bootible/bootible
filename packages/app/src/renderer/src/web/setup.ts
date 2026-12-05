import type { DeviceEntry } from "@bootible/core";
import { surface } from "../lib/surface";
import { createWebBridge } from "./bridge";
import { setWebRegistry } from "./registry";

// Imported first by web/main.ts: everything after it (the adapters, the wizard
// screens) finds the page already marked as the web surface, with a bridge in
// place of the desktop app's.

/** The device registry, read from registry/devices when the page was built. */
declare const __REGISTRY__: DeviceEntry[];

surface.web = true;
setWebRegistry(__REGISTRY__);
window.bootible = createWebBridge(__REGISTRY__);
