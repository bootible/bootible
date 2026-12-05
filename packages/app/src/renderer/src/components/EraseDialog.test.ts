// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { confirmErase } from "./EraseDialog";

const click = (node: Element | null | undefined) =>
  node?.dispatchEvent(new Event("click", { bubbles: true }));

const opts = {
  title: "Erase this drive?",
  target: "SanDisk Ultra, 28.7 GB, E:",
  consequence: "then your setup files are copied to it",
  confirmLabel: "Erase and copy",
};

// jsdom has the element but not the modal methods; give it the two the dialog
// uses, with the browser's behaviour (close() fires "close").
const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
let hadShowModal: unknown;
let hadClose: unknown;
beforeEach(() => {
  hadShowModal = proto.showModal;
  hadClose = proto.close;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  proto.showModal = hadShowModal;
  proto.close = hadClose;
  document.body.replaceChildren();
});

describe("confirmErase", () => {
  it("names the drive, states the consequence and focuses Cancel", () => {
    void confirmErase(opts);
    const dialog = document.querySelector("dialog");
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(dialog?.querySelector("h2")?.textContent).toBe("Erase this drive?");
    expect(dialog?.querySelector("strong")?.textContent).toBe("SanDisk Ultra, 28.7 GB, E:");
    expect(dialog?.textContent).toContain(
      "Everything on SanDisk Ultra, 28.7 GB, E: will be erased, then your setup files are copied to it.",
    );
    expect(dialog?.textContent).toContain("This can't be undone.");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(dialog?.getAttribute("aria-labelledby")).toBe(dialog?.querySelector("h2")?.id);
  });

  it("resolves true only for the danger button, and removes itself", async () => {
    const p = confirmErase(opts);
    const danger = document.querySelector(".media-danger-btn");
    expect(danger?.textContent).toBe("Erase and copy");
    click(danger);
    expect(await p).toBe(true);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("resolves false for Cancel", async () => {
    const p = confirmErase(opts);
    click(document.querySelector("dialog .btn-ghost"));
    expect(await p).toBe(false);
  });

  it("resolves false when dismissed (Escape closes the dialog)", async () => {
    const p = confirmErase(opts);
    document.querySelector("dialog")?.dispatchEvent(new Event("close"));
    expect(await p).toBe(false);
  });

  it("answers no when modal dialogs aren't available", async () => {
    proto.showModal = undefined;
    expect(await confirmErase(opts)).toBe(false);
    expect(document.querySelector("dialog")).toBeNull();
  });
});
