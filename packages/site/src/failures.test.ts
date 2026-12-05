import { describe, expect, it } from "vitest";
import {
  CheckError,
  checkFailureCopy,
  failureFor,
  SEND_FAILED,
  sendFailureCopy,
  unknownFailureCopy,
  unsendableCopy,
} from "./failures";

/** A DOMException-like error, as WebUSB throws them. */
function domError(name: string): Error {
  const e = new Error("raw system text");
  e.name = name;
  return e;
}

describe("failureFor", () => {
  it("keeps the code of a CheckError", () => {
    expect(failureFor(new CheckError("not-allowed"), "connect")).toBe("not-allowed");
    expect(failureFor(new CheckError("none-picked"), "read")).toBe("none-picked");
  });

  it("treats a failed claim while connecting as the device being busy", () => {
    expect(failureFor(domError("NetworkError"), "connect")).toBe("busy");
  });

  it("treats an access-denied open while connecting as the device being busy", () => {
    expect(failureFor(domError("SecurityError"), "connect")).toBe("busy");
  });

  it("treats a lost device as unplugged, whenever it happens", () => {
    expect(failureFor(domError("NotFoundError"), "connect")).toBe("unplugged");
    expect(failureFor(domError("NotFoundError"), "read")).toBe("unplugged");
  });

  it("treats a transfer error while reading as unplugged", () => {
    expect(failureFor(domError("NetworkError"), "read")).toBe("unplugged");
  });

  it("does not guess at anything else", () => {
    expect(failureFor(new Error("boom"), "connect")).toBeUndefined();
    expect(failureFor("a string", "read")).toBeUndefined();
    expect(failureFor(null, "read")).toBeUndefined();
  });
});

describe("checkFailureCopy", () => {
  it("names what went wrong and what to do for each failure", () => {
    expect(checkFailureCopy("none-picked")).toBe(
      "No device was chosen. Plug it in, check USB debugging is on, and try again.",
    );
    expect(checkFailureCopy("not-allowed")).toBe(
      "The device did not allow this computer. Unlock it, tap Allow on the prompt, and try again. If no prompt appears, unplug the device and plug it back in.",
    );
    expect(checkFailureCopy("stopped")).toBe(
      "Stopped waiting for the device. Try again and tap Allow on its prompt. If no prompt appears, unplug the device and plug it back in.",
    );
    expect(checkFailureCopy("busy")).toBe(
      "Something else on this computer is using the device. Close the bootible app, Android Studio and any adb window, then try again.",
    );
    expect(checkFailureCopy("unplugged")).toBe(
      "The device was disconnected. Plug it back in and try again.",
    );
  });
});

describe("unknownFailureCopy", () => {
  it("says the connection went wrong while connecting", () => {
    expect(unknownFailureCopy("connect")).toBe(
      "Something went wrong while connecting to the device. Unplug it, plug it back in and try again.",
    );
  });

  it("says the read went wrong while reading", () => {
    expect(unknownFailureCopy("read")).toBe(
      "Something went wrong while reading the device. Unplug it, plug it back in and try again.",
    );
  });
});

describe("sendFailureCopy", () => {
  it("asks for a pause when rate limited", () => {
    expect(sendFailureCopy(429)).toBe(
      "Too many tries from this network just now. Wait a minute and try again.",
    );
  });

  it("says the registry is closed for the day on 503", () => {
    expect(sendFailureCopy(503)).toBe(
      "The registry is not taking new devices today. Try again tomorrow.",
    );
  });

  it("says nothing was saved on a refusal", () => {
    for (const status of [400, 403, 500, 404, 502]) {
      expect(sendFailureCopy(status)).toBe("The registry did not accept this. Nothing was saved.");
    }
  });

  it("says bootible could not be reached when the request never landed", () => {
    expect(SEND_FAILED).toBe("Could not reach bootible. Check your connection and try again.");
  });
});

describe("unsendableCopy", () => {
  it("names the field the device did not report", () => {
    expect(unsendableCopy("the device did not report its model (ro.product.model)")).toBe(
      "This device did not report its model (ro.product.model), so it cannot be added.",
    );
  });

  it("passes on any other reason the sighting was refused", () => {
    expect(unsendableCopy("model is longer than 64 characters")).toBe(
      "This device cannot be added: model is longer than 64 characters.",
    );
  });
});
