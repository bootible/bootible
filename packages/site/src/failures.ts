/**
 * What can go wrong on the device check page, and the words the owner sees for
 * each. Pure, so every decision here is tested without a device or a network.
 */

export type CheckFailure =
  | "unsupported"
  | "none-picked"
  | "busy"
  | "not-allowed"
  | "stopped"
  | "unplugged";

export class CheckError extends Error {
  constructor(readonly code: CheckFailure) {
    super(code);
    this.name = "CheckError";
  }
}

/** When the error happened: opening the device, or running a command on it. */
export type Phase = "connect" | "read";

function errorName(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "name" in e && typeof e.name === "string"
    ? e.name
    : undefined;
}

/**
 * The failure an error from WebUSB means, or undefined when it is not one we can
 * name. While connecting, a NetworkError is the interface already claimed and a
 * SecurityError is the device already opened by another program (adb on Windows);
 * while reading, a NetworkError is the cable pulled. A NotFoundError is always a
 * device that has gone.
 */
export function failureFor(e: unknown, phase: Phase): CheckFailure | undefined {
  if (e instanceof CheckError) return e.code;
  switch (errorName(e)) {
    case "NotFoundError":
      return "unplugged";
    case "NetworkError":
      return phase === "connect" ? "busy" : "unplugged";
    case "SecurityError":
      return phase === "connect" ? "busy" : undefined;
    default:
      return undefined;
  }
}

const CHECK_FAILURE_COPY: Record<CheckFailure, string> = {
  unsupported:
    "This page needs Chrome or Edge on a computer. It reads your device over USB, which other browsers cannot do.",
  "none-picked": "No device was chosen. Plug it in, check USB debugging is on, and try again.",
  "not-allowed":
    "The device did not allow this computer. Unlock it, tap Allow on the prompt, and try again. If no prompt appears, unplug the device and plug it back in.",
  stopped:
    "Stopped waiting for the device. Try again and tap Allow on its prompt. If no prompt appears, unplug the device and plug it back in.",
  busy: "Something else on this computer is using the device. Close the bootible app, Android Studio and any adb window, then try again.",
  unplugged: "The device was disconnected. Plug it back in and try again.",
};

export function checkFailureCopy(failure: CheckFailure): string {
  return CHECK_FAILURE_COPY[failure];
}

const UNKNOWN_FAILURE_COPY: Record<Phase, string> = {
  connect:
    "Something went wrong while connecting to the device. Unplug it, plug it back in and try again.",
  read: "Something went wrong while reading the device. Unplug it, plug it back in and try again.",
};

/** For an error failureFor cannot name. Raw system text is never shown. */
export function unknownFailureCopy(phase: Phase): string {
  return UNKNOWN_FAILURE_COPY[phase];
}

/** For a send that never reached the registry. */
export const SEND_FAILED = "Could not reach bootible. Check your connection and try again.";

/** The words for a send the registry answered with anything but 204. */
export function sendFailureCopy(status: number): string {
  if (status === 429)
    return "Too many tries from this network just now. Wait a minute and try again.";
  if (status === 503) return "The registry is not taking new devices today. Try again tomorrow.";
  return "The registry did not accept this. Nothing was saved.";
}

const DID_NOT_REPORT = /^the device did not report its (.+)$/;

/** Why a read cannot be added, from the error sightingFor returned. */
export function unsendableCopy(error: string): string {
  const field = error.match(DID_NOT_REPORT)?.[1];
  return field
    ? `This device did not report its ${field}, so it cannot be added.`
    : `This device cannot be added: ${error}.`;
}
