// @vitest-environment jsdom
import type { ApplyDeviceResult, WriteStartResult } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiskRow } from "./DiskPicker";
import {
  type MediaActionMethod,
  type MediaActionResult,
  MediaBuilder,
  type MediaMethod,
  type MediaReceipt,
  type MediaWriteMethod,
} from "./MediaBuilder";
import type { WriteFinished } from "./WriteFlow";

const flush = () => new Promise((r) => setTimeout(r, 0));

const sandisk: DiskRow = {
  number: 3,
  name: "SanDisk Ultra",
  sizeGb: 28.7,
  letters: "E:",
  label: "",
};

function writeMethod(over: Partial<MediaWriteMethod["flow"]> = {}): MediaWriteMethod {
  return {
    kind: "write",
    id: "usb",
    label: "Build USB",
    intro: "Writes a USB for your device.",
    flow: {
      writer: "windows-install",
      mode: "number",
      fetchDisks: async () => [sandisk],
      start: vi.fn(async (): Promise<WriteStartResult | WriteFinished> => ({ started: true })),
      cancel: async () => ({ ok: true }),
      eject: async () => ({ ok: true }),
      startMessage: "Waiting for Windows permission.",
      nextSteps: "Plug it in and boot from it.",
      ...over,
    },
  };
}

function actionMethod(
  id: string,
  label: string,
  run: () => Promise<MediaActionResult>,
  unavailable?: () => Promise<string>,
): MediaActionMethod {
  return {
    kind: "action",
    id,
    label,
    intro: `${label} intro.`,
    actionLabel: label,
    run,
    unavailable,
  };
}

function mount(methods: MediaMethod[]) {
  const onDone = vi.fn((_receipt: MediaReceipt) => {});
  const builder = MediaBuilder({
    methods,
    onDone,
    completionExtra: () => {
      const b = document.createElement("button");
      b.className = "find-device";
      b.textContent = "Find my device";
      return b;
    },
  });
  document.body.replaceChildren(builder.root);
  const tab = (id: string) =>
    builder.root.querySelector<HTMLButtonElement>(
      `[role=tab][data-tab="${id}"]`,
    ) as HTMLButtonElement;
  const panel = (id: string) =>
    document.getElementById(tab(id).getAttribute("aria-controls") ?? "") as HTMLElement;
  return { builder, onDone, tab, panel };
}

afterEach(() => document.body.replaceChildren());

describe("MediaBuilder: choosing the outcome (findings 27, 48)", () => {
  it("offers the methods as real tabs, with Build USB first and only its panel shown", () => {
    const m = mount([
      writeMethod(),
      actionMethod("export", "Export", async () => ({ kind: "cancelled" })),
    ]);
    const tabs = [...m.builder.root.querySelectorAll("[role=tab]")];
    expect(tabs.map((t) => t.textContent)).toEqual(["Build USB", "Export"]);
    expect(m.builder.root.querySelector("[role=tablist]")).not.toBeNull();
    expect(m.tab("usb").getAttribute("aria-selected")).toBe("true");
    expect(m.panel("usb").hidden).toBe(false);
    expect(m.panel("export").hidden).toBe(true);
  });

  it("with one outcome, shows no tab to press: it would look like a button that does nothing", () => {
    const m = mount([actionMethod("download", "Download", async () => ({ kind: "cancelled" }))]);
    expect((m.builder.root.querySelector("[role=tablist]") as HTMLElement).hidden).toBe(true);
    expect(m.panel("download").hidden).toBe(false);
    const pressable = [...m.builder.root.querySelectorAll<HTMLElement>("button")].filter(
      (b) => !b.closest("[hidden]"),
    );
    expect(pressable.map((b) => b.textContent)).toEqual(["Download"]);
  });

  it("shows one primary button at a time: the selected outcome's", () => {
    const m = mount([
      writeMethod(),
      actionMethod("export", "Export", async () => ({ kind: "cancelled" })),
    ]);
    const visiblePrimaries = () =>
      [...m.builder.root.querySelectorAll<HTMLElement>(".btn-primary")].filter(
        (b) => !b.closest("[hidden]"),
      );
    expect(visiblePrimaries().map((b) => b.textContent)).toEqual(["Write USB"]);
    m.tab("export").click();
    expect(visiblePrimaries().map((b) => b.textContent)).toEqual(["Export"]);
  });

  it("puts the source step before the drive step when the outcome needs one", () => {
    const method = writeMethod();
    method.source = () => {
      const s = document.createElement("section");
      s.className = "the-source";
      return s;
    };
    const m = mount([method]);
    const source = m.panel("usb").querySelector(".the-source") as HTMLElement;
    const flow = m.panel("usb").querySelector(".write-flow") as HTMLElement;
    expect(source.compareDocumentPosition(flow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("MediaBuilder: writing", () => {
  async function begin(m: ReturnType<typeof mount>) {
    await m.builder.enter();
    m.panel("usb").querySelector<HTMLInputElement>(".disk-radio")?.click();
    const confirm = m.panel("usb").querySelector<HTMLInputElement>(".media-confirm input");
    if (confirm) {
      confirm.checked = true;
      confirm.dispatchEvent(new Event("change", { bubbles: true }));
    }
    m.panel("usb").querySelector<HTMLButtonElement>(".btn-primary")?.click();
    await flush();
  }

  it("the review names the exact drive before anything can be written", async () => {
    const m = mount([writeMethod()]);
    await m.builder.enter();
    const write = m.panel("usb").querySelector<HTMLButtonElement>(".btn-primary");
    expect(write?.disabled).toBe(true);
    m.panel("usb").querySelector<HTMLInputElement>(".disk-radio")?.click();
    expect(m.panel("usb").querySelector(".media-confirm-text")?.textContent).toBe(
      "I understand everything on SanDisk Ultra, 28.7 GB, E: will be erased. This can't be undone.",
    );
    expect(write?.disabled).toBe(true);
  });

  it("locks the other outcomes while a write runs, and says why", async () => {
    const m = mount([
      writeMethod(),
      actionMethod("export", "Export", async () => ({ kind: "cancelled" })),
    ]);
    await begin(m);
    expect(m.builder.running).toBe(true);
    expect(m.tab("export").disabled).toBe(true);
    expect(m.builder.root.querySelector(".tabs-reason")?.textContent).toContain(
      "A write is running.",
    );
    m.builder.onProgress({ status: "done", pct: 100, message: "", writer: "windows-install" });
    expect(m.builder.running).toBe(false);
    expect(m.tab("export").disabled).toBe(false);
  });

  it("ends a write in the shared completion panel with next steps and find-my-device", async () => {
    const m = mount([writeMethod()]);
    await begin(m);
    m.builder.onProgress({ status: "done", pct: 100, message: "", writer: "windows-install" });
    const complete = m.panel("usb").querySelector(".media-complete") as HTMLElement;
    expect(complete.hidden).toBe(false);
    expect(complete.querySelector(".media-complete-title")?.textContent).toBe("USB ready");
    expect(complete.querySelector(".media-complete-next")?.textContent).toBe(
      "Plug it in and boot from it.",
    );
    expect(complete.querySelector(".media-complete-actions")?.textContent).toBe("Eject");
    // Find my device is a secondary action inside the panel, not a second primary.
    expect(complete.querySelector(".find-device")).not.toBeNull();
    expect(m.builder.root.querySelector(".find-device.btn-primary")).toBeNull();
  });

  it("ignores progress that belongs to another writer", async () => {
    const m = mount([writeMethod()]);
    await begin(m);
    m.builder.onProgress({ status: "done", pct: 100, message: "", writer: "deck-reimage" });
    expect(m.builder.running).toBe(true);
  });

  it("a copy with no progress stream finishes in the same completion panel", async () => {
    const m = mount([
      writeMethod({
        writer: undefined,
        mode: "letter",
        erase: "optional",
        doneTitle: "Kit copied",
        cancel: undefined,
        start: async () => ({ started: true, finished: true, message: "Copied to E:\\." }),
      }),
    ]);
    await m.builder.enter();
    m.panel("usb").querySelector<HTMLInputElement>(".disk-radio")?.click();
    const write = m.panel("usb").querySelector<HTMLButtonElement>(".btn-primary");
    expect(write?.textContent).toBe("Write USB");
    // Erasing is optional here, so the copy can start without the tick.
    expect(write?.disabled).toBe(false);
    write?.click();
    await flush();
    const complete = m.panel("usb").querySelector(".media-complete") as HTMLElement;
    expect(complete.hidden).toBe(false);
    expect(complete.querySelector(".media-complete-title")?.textContent).toBe("Kit copied");
    expect(complete.querySelector(".media-complete-next")?.textContent).toBe("Copied to E:\\.");
    expect(m.builder.running).toBe(false);
  });

  it("an optional erase is confirmed by name, and declining changes nothing", async () => {
    const start = vi.fn(async (): Promise<WriteFinished> => ({ started: true, finished: true }));
    const confirm = vi.fn(async () => false);
    const m = mount([writeMethod({ writer: undefined, erase: "optional", confirm, start })]);
    await m.builder.enter();
    m.panel("usb").querySelector<HTMLInputElement>(".disk-radio")?.click();
    const box = m.panel("usb").querySelector<HTMLInputElement>(".media-confirm input");
    expect(m.panel("usb").querySelector(".media-confirm-text")?.textContent).toContain(
      "Erase SanDisk Ultra, 28.7 GB, E: first.",
    );
    if (box) {
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
    m.panel("usb").querySelector<HTMLButtonElement>(".btn-primary")?.click();
    await flush();
    expect(confirm).toHaveBeenCalledWith(sandisk, true);
    expect(start).not.toHaveBeenCalled();
    expect(box?.checked).toBe(false);
    expect(m.builder.running).toBe(false);
  });
});

describe("MediaBuilder: one-step outcomes", () => {
  const press = async (m: ReturnType<typeof mount>, id: string) => {
    m.tab(id).click();
    m.panel(id).querySelector<HTMLButtonElement>(".btn-primary")?.click();
    await flush();
  };

  it("hands a saved export to the done screen with its receipt", async () => {
    const receipt: MediaReceipt = {
      eyebrow: "Exported",
      title: "Config file saved",
      sub: "Saved on this computer.",
      rows: [["saved", "C:\\x\\config.yml"]],
      artifactPath: "C:\\x\\config.yml",
    };
    const m = mount([actionMethod("export", "Export", async () => ({ kind: "done", receipt }))]);
    await m.builder.enter();
    await press(m, "export");
    expect(m.onDone).toHaveBeenCalledWith(receipt);
  });

  it("a cancelled save changes nothing on screen", async () => {
    const m = mount([actionMethod("export", "Export", async () => ({ kind: "cancelled" }))]);
    await m.builder.enter();
    await press(m, "export");
    expect(m.onDone).not.toHaveBeenCalled();
    expect(m.panel("export").querySelector(".media-outcome")?.childElementCount).toBe(0);
  });

  it("shows a failure as an error with its details, never as done", async () => {
    const m = mount([
      actionMethod("export", "Export", async () => ({
        kind: "error",
        error: { message: "Couldn't save there.", detail: "EACCES" },
      })),
    ]);
    await m.builder.enter();
    await press(m, "export");
    expect(m.panel("export").querySelector(".status-error")?.textContent).toContain(
      "Couldn't save there.",
    );
    expect(m.onDone).not.toHaveBeenCalled();
  });

  it("a thrown action is reported, and the button comes back", async () => {
    const m = mount([
      actionMethod("export", "Export", async () => {
        throw new Error("boom");
      }),
    ]);
    await m.builder.enter();
    await press(m, "export");
    expect(m.panel("export").querySelector(".status-error")?.textContent).toContain(
      "That didn't finish.",
    );
    expect(m.panel("export").querySelector<HTMLButtonElement>(".btn-primary")?.disabled).toBe(
      false,
    );
  });

  it("a saved kit ends in the shared completion panel", async () => {
    const m = mount([
      actionMethod("kit", "Save kit", async () => ({
        kind: "complete",
        title: "Kit saved",
        nextSteps: "Copy it to the device.",
      })),
    ]);
    await m.builder.enter();
    await press(m, "kit");
    const complete = m.panel("kit").querySelector(".media-complete") as HTMLElement;
    expect(complete.hidden).toBe(false);
    expect(complete.querySelector(".media-complete-title")?.textContent).toBe("Kit saved");
    expect(complete.querySelector(".find-device")).not.toBeNull();
  });

  it("Blocked is its own state, not the done screen, and a setup on this device locks the tabs (finding 33)", async () => {
    let result: ApplyDeviceResult = { status: "blocked" };
    let finish: (() => void) | null = null;
    const m = mount([
      writeMethod(),
      {
        kind: "apply",
        id: "device",
        label: "Run on device",
        intro: "Applies your setup now.",
        flow: {
          actionLabel: "Apply now",
          deviceName: () => "ROG Ally",
          waitingMessage: () => "Waiting for Windows permission.",
          api: () => ({
            apply: () =>
              new Promise<ApplyDeviceResult>((resolve) => {
                finish = () => resolve(result);
              }),
            onProgress: () => () => {},
            openPath: async () => "",
          }),
        },
      },
    ]);
    await m.builder.enter();
    m.tab("device").click();
    const press = async () => {
      m.panel("device").querySelector<HTMLButtonElement>(".btn-primary")?.click();
      await flush();
    };
    await press();
    // While it runs, the other outcome can't be chosen.
    expect(m.builder.running).toBe(true);
    expect(m.tab("usb").disabled).toBe(true);
    expect(m.builder.root.querySelector(".tabs-reason")?.textContent).toContain(
      "A setup is running on this device.",
    );
    (finish as unknown as () => void)();
    await flush();
    expect(m.builder.running).toBe(false);
    const block = () => m.panel("device").querySelector(".media-state") as HTMLElement;
    expect(block().dataset.state).toBe("blocked");
    expect(block().querySelector(".icon-warning")).not.toBeNull();
    expect(block().querySelector(".icon-check")).toBeNull();
    expect(m.onDone).not.toHaveBeenCalled();
    expect(m.panel("device").querySelector(".media-complete")?.hasAttribute("hidden")).toBe(true);

    result = { status: "done" };
    await press();
    (finish as unknown as () => void)();
    await flush();
    expect(block()).toBeNull();
    expect(m.onDone).not.toHaveBeenCalled();
  });

  it("an outcome that can't be used here stays in place, disabled, with the reason (finding 34)", async () => {
    const run = vi.fn(async (): Promise<MediaActionResult> => ({ kind: "cancelled" }));
    let reason = "bootible isn't running on a supported handheld.";
    const m = mount([actionMethod("device", "Run on device", run, async () => reason)]);
    await m.builder.enter();
    const btn = m.panel("device").querySelector<HTMLButtonElement>(".btn-primary");
    expect(m.tab("device")).not.toBeNull();
    expect(btn?.disabled).toBe(true);
    expect(m.panel("device").querySelector(".media-unavailable")?.textContent).toBe(reason);
    btn?.click();
    await flush();
    expect(run).not.toHaveBeenCalled();
    // Checked again each time the screen opens.
    reason = "";
    await m.builder.enter();
    expect(btn?.disabled).toBe(false);
    expect(m.panel("device").querySelector(".media-unavailable")?.hasAttribute("hidden")).toBe(
      true,
    );
  });
});

describe("MediaBuilder: notes", () => {
  it("reports work going on beside the build in one status line", () => {
    const m = mount([writeMethod()]);
    m.builder.report({ kind: "loading", message: "Setting up streaming on this PC…" });
    expect(m.builder.root.querySelector(".media-note")?.textContent).toBe(
      "Setting up streaming on this PC…",
    );
    m.builder.report(null);
    expect(m.builder.root.querySelector(".media-note")?.childElementCount).toBe(0);
  });
});
