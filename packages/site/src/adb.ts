/**
 * The device over WebUSB, through Tango. Deliberately thin: it opens the device,
 * runs read-only shell commands and releases it. Which error means what lives in
 * failures.ts, where it is tested.
 */
import {
  Adb,
  type AdbAuthenticator,
  AdbDaemonTransport,
  AdbPublicKeyAuthenticator,
  AdbSignatureAuthenticator,
} from "@yume-chan/adb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { AdbDaemonWebUsbDevice, AdbDaemonWebUsbDeviceManager } from "@yume-chan/adb-daemon-webusb";
import { CheckError, failureFor, type Phase } from "./failures";

export { CheckError, type CheckFailure } from "./failures";

export interface Device {
  run(command: string): Promise<string>;
  close(): Promise<void>;
}

/** How long the owner has to tap Allow before the check gives up. */
const ALLOW_TIMEOUT_MS = 60_000;

/** The name the device lists this computer's key under in its USB debugging list. */
const KEY_NAME = "bootible.dev";

export function webUsbAvailable(): boolean {
  return AdbDaemonWebUsbDeviceManager.BROWSER !== undefined;
}

/** Turns a WebUSB error into a CheckError when it is one we can name. */
function named(e: unknown, phase: Phase): unknown {
  if (phase === "connect" && e instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
    return new CheckError("busy");
  }
  const failure = failureFor(e, phase);
  return failure ? new CheckError(failure) : e;
}

/** The public key goes to the device only when it does not already trust one of
 *  ours, and that is when it shows the owner the Allow prompt. */
function notifyingPublicKey(onWaiting: () => void): AdbAuthenticator {
  return async function* (credentialStore, getNextRequest) {
    for await (const packet of AdbPublicKeyAuthenticator(credentialStore, getNextRequest)) {
      onWaiting();
      yield packet;
    }
  };
}

async function authenticate(
  device: AdbDaemonWebUsbDevice,
  onWaiting: () => void,
  stop: AbortSignal,
): Promise<AdbDaemonTransport> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const connection = await device.connect();
    // The owner's time to tap Allow starts once the device is open. The race
    // below is the timeout's only reader, and the timer is cleared on the way
    // out, so it never rejects with nobody listening.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new CheckError("not-allowed")), ALLOW_TIMEOUT_MS);
    });
    // A refusal on the device sends nothing back, so the owner can also stop the wait.
    const stopped = new Promise<never>((_, reject) => {
      stop.addEventListener("abort", () => reject(new CheckError("stopped")), { once: true });
    });
    return await Promise.race([
      AdbDaemonTransport.authenticate({
        serial: device.serial,
        connection,
        credentialStore: new AdbWebCredentialStore(KEY_NAME),
        authenticators: [AdbSignatureAuthenticator, notifyingPublicKey(onWaiting)],
      }),
      timeout,
      stopped,
    ]);
  } catch (e) {
    // A failed claim or authenticate leaves the device open; release it so the
    // next try (or the desktop app) can claim it. It may already be gone.
    await device.raw.close().catch(() => undefined);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Opens the browser's device picker, connects and authenticates. onWaiting fires
 *  when the device is asking its owner to tap Allow; aborting stop ends that wait. */
export async function connect(onWaiting: () => void, stop: AbortSignal): Promise<Device> {
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  if (!manager) throw new CheckError("unsupported");

  let adb: Adb;
  try {
    const picked = await manager.requestDevice();
    if (!picked) throw new CheckError("none-picked");
    adb = new Adb(await authenticate(picked, onWaiting, stop));
  } catch (e) {
    throw named(e, "connect");
  }

  const unplugged = adb.disconnected.then(() => {
    throw new CheckError("unplugged");
  });
  // Nobody may be waiting on a command when the cable comes out.
  unplugged.catch(() => undefined);

  return {
    async run(command) {
      try {
        return await Promise.race([adb.subprocess.noneProtocol.spawnWaitText(command), unplugged]);
      } catch (e) {
        throw named(e, "read");
      }
    },
    async close() {
      // Releases the interface so the desktop app can claim the device. Closing
      // a device that was unplugged has nothing to release.
      await adb.close().catch(() => undefined);
    },
  };
}
