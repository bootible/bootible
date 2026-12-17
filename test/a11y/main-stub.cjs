// Loaded into the app's main process by the accessibility walk (electron -r),
// before the app's own code. It stands in for the things the walk cannot
// have, or must not read, on the machine it runs on: a USB drive, a write to it,
// a handheld to set up and the setup itself, a person answering a save or folder
// window, and that person's SSH keys.
// Nothing here ships: the app's own code is untouched.
"use strict";

const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { dialog, ipcMain } = require("electron");

// Save and folder windows answer at once, inside the walk's throwaway folder.
const saved = join(process.env.TEMP, "saved");
mkdirSync(saved, { recursive: true });
dialog.showSaveDialog = async (_win, options) => ({
  canceled: false,
  filePath: join(saved, (options?.defaultPath ?? "config.yml").split(/[\\/]/).pop()),
});
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [saved] });

// On a desk with more than one screen, keep out of the way of whoever is working:
// open on a screen that is not the main one, without taking the keyboard. The
// checks talk to the window directly, so they need neither.
require("electron").app.on("browser-window-created", (_event, win) => {
  // The screen reader test needs the window in front, with the keyboard.
  if (process.env.BOOTIBLE_TEST_IN_FRONT) return;
  const { screen } = require("electron");
  const main = screen.getPrimaryDisplay();
  const other = screen.getAllDisplays().find((display) => display.id !== main.id);
  if (!other) return;
  const { width, height } = win.getBounds();
  win.setBounds({ x: other.workArea.x + 40, y: other.workArea.y + 40, width, height });
  win.show = () => win.showInactive();
});

const DISK = { number: 9, name: "Stand-in USB drive", sizeGb: 32, letters: "X:", label: "STANDIN" };

/** Sends progress for the write in flight; null when none is running. */
let running = null;
let writes = 0;

// A made-up public key, so the Access screen never shows (and a screen reader never
// reads out) the SSH keys of whoever runs the checks, and nothing is written to
// their .ssh folder.
const SSH_KEY = {
  id: "stand-in.pub",
  label: "stand-in key",
  type: "ssh-ed25519",
  publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIStandInKeyNotARealKeyStandInKeyNotAReal stand-in key",
};

const fakes = {
  "ssh:host-keys": () => [SSH_KEY],
  "ssh:generate-key": () => SSH_KEY,
  "usb:disks": async () => [DISK],
  // The first write stays at 35% until Cancel is pressed, so the progress panel
  // can be checked. The next one finishes, so the finished panel can be.
  "usb:write": (event) => {
    const send = (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send("usb:progress", { writer: "windows-install", ...progress });
      }
    };
    writes += 1;
    if (writes % 2 === 1) {
      running = send;
      setTimeout(() => send({ pct: 35, message: "Copying Windows to the USB drive.", status: "running" }), 200);
    } else {
      setTimeout(() => send({ pct: 100, message: "Done. The USB drive is ready.", status: "done" }), 400);
    }
    return { started: true };
  },
  // The app runs on a handheld, so Run on device can be used, and the setup it
  // starts is a stand-in that ends with one step done, one skipped and one failed.
  // Nothing on this computer is changed.
  "device:get": () => ({
    id: "rog-ally",
    name: "Stand-in handheld",
    os: "windows",
    system: "Windows 11",
    provisioning: "on-device",
    emulationCount: 0,
  }),
  "device:apply": (event) =>
    new Promise((resolve) => {
      const logPath = join(process.env.TEMP, "apply.log");
      const send = (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send("device:apply-progress", progress);
      };
      const step = (id, label, status, detail) =>
        send({ type: "step", step: { id, label, status, ...(detail ? { detail } : {}) } });
      send({
        type: "plan",
        steps: [
          { id: "prepare", label: "Get ready" },
          { id: "module:power", label: "Power & thermals" },
          { id: "module:ssh-key", label: "SSH access" },
        ],
        logPath,
      });
      setTimeout(() => {
        send({ type: "started" });
        step("prepare", "Get ready", "ok");
        step("module:power", "Power & thermals", "failed", "powercfg /setactive x\nexit code 1");
        step("module:ssh-key", "SSH access", "skipped", "no SSH public key provided");
        send({ type: "log", lines: ["[stand-in] winget ready", "[stand-in] exit code 1"] });
        send({ type: "end" });
        // As in main, the result can reach the renderer before the events.
        resolve({ status: "done", logPath });
      }, 200);
    }),
  "usb:cancel": () => {
    if (!running) return { ok: false, message: "Nothing is running." };
    // As the real writer does: it says it is stopping, then takes a moment to stop.
    const send = running;
    running = null;
    const message = "Stopping. This can take a few minutes. Nothing on the USB drive has been changed yet.";
    send({ pct: 35, message, status: "cancelling" });
    setTimeout(
      () => send({ pct: 35, message: "Cancelled. The USB drive was not changed.", status: "cancelled" }),
      1000,
    );
    return { ok: true, message };
  },
};

const seen = new Set();
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => {
  if (fakes[channel]) seen.add(channel);
  return handle(channel, fakes[channel] ?? listener);
};

// A renamed channel would leave the real USB code in place without anyone
// noticing: stop the walk instead.
require("electron").app.whenReady().then(() => {
  setTimeout(() => {
    const missing = Object.keys(fakes).filter((channel) => !seen.has(channel));
    if (missing.length > 0) {
      console.error(`a11y stand-ins: the app never registered ${missing.join(", ")}`);
      process.exit(3);
    }
  }, 5000);
});
