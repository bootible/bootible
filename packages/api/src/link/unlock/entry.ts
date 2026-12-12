// What `build:unlock` bundles into the script the approve page loads.
import { installUnlock, type PhonePage, type PhoneWindow } from "./page";

const win = globalThis as unknown as PhoneWindow & { document: PhonePage };
installUnlock(win, win.document);
