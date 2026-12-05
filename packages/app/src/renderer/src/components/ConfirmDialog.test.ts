// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { confirmDialog } from "./ConfirmDialog";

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

const opts = {
  title: "Delete this profile?",
  body: "“Couch setup” will be removed from this PC.",
  confirmLabel: "Delete profile",
};
const button = (action: string) =>
  document.querySelector<HTMLButtonElement>(`dialog [data-action="${action}"]`);

describe("confirmDialog", () => {
  it("opens a modal dialog named by its title and described by its body", () => {
    void confirmDialog({ ...opts, warning: "This can't be undone." });
    const dialog = document.querySelector("dialog");
    expect(dialog?.hasAttribute("open")).toBe(true);
    const h2 = dialog?.querySelector("h2");
    expect(h2?.textContent).toBe("Delete this profile?");
    expect(dialog?.getAttribute("aria-labelledby")).toBe(h2?.id);
    const body = dialog?.querySelector(".media-dialog-body");
    expect(body?.textContent).toBe("“Couch setup” will be removed from this PC.");
    expect(dialog?.getAttribute("aria-describedby")).toBe(body?.id);
    expect(dialog?.textContent).toContain("This can't be undone.");
    expect(button("confirm")?.textContent).toBe("Delete profile");
  });

  it("focuses Cancel, so Enter never confirms", () => {
    void confirmDialog(opts);
    expect(document.activeElement).toBe(button("cancel"));
  });

  it("resolves true only for the confirm button, and removes itself", async () => {
    const p = confirmDialog(opts);
    button("confirm")?.click();
    expect(await p).toBe(true);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("resolves false for Cancel and for Escape", async () => {
    const cancelled = confirmDialog(opts);
    button("cancel")?.click();
    expect(await cancelled).toBe(false);
    const dismissed = confirmDialog(opts);
    document.querySelector("dialog")?.dispatchEvent(new Event("close"));
    expect(await dismissed).toBe(false);
  });

  it("styles the confirm button as danger only when asked", () => {
    void confirmDialog(opts);
    expect(button("confirm")?.className).toBe("btn-primary");
    document.body.replaceChildren();
    void confirmDialog({ ...opts, danger: true });
    expect(button("confirm")?.className).toBe("media-danger-btn");
  });

  it("accepts nodes for the body", () => {
    const strong = document.createElement("strong");
    strong.textContent = "E:";
    void confirmDialog({
      ...opts,
      body: ["Everything on ", strong, " goes."].map((n) =>
        typeof n === "string" ? document.createTextNode(n) : n,
      ),
    });
    expect(document.querySelector("dialog strong")?.textContent).toBe("E:");
    expect(document.querySelector(".media-dialog-body")?.textContent).toBe(
      "Everything on E: goes.",
    );
  });

  it("returns focus to the control that opened it", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const p = confirmDialog(opts);
    button("cancel")?.click();
    await p;
    expect(document.activeElement).toBe(opener);
  });

  it("answers no when modal dialogs aren't available", async () => {
    proto.showModal = undefined;
    expect(await confirmDialog(opts)).toBe(false);
    expect(document.querySelector("dialog")).toBeNull();
  });
});
