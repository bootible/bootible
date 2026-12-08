// @vitest-environment jsdom
import type { KeptDownload, KeptRef } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type KeptDownloadApi, KeptDownloadRow, keptSummary } from "./KeptDownload";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => document.body.replaceChildren());

const iso: KeptRef = { kind: "windows-iso", isoId: "win11-latest-en-gb" };
const kept: KeptDownload = {
  path: "C:\\Users\\me\\AppData\\Roaming\\bootible\\downloads\\windows\\win11-latest-en-gb.iso",
  sizeBytes: 5.4 * 1024 ** 3,
  savedAt: "2026-12-08T03:00:00.000Z",
};

function mount(over: Partial<KeptDownloadApi> = {}) {
  const api: KeptDownloadApi = {
    keptDownload: vi.fn(async () => kept),
    removeKeptDownload: vi.fn(async () => true),
    showKeptDownload: vi.fn(async () => {}),
    ...over,
  };
  const onRemoved = vi.fn();
  const row = KeptDownloadRow(api, onRemoved);
  document.body.append(row.root);
  const button = (action: string) =>
    row.root.querySelector<HTMLButtonElement>(`[data-action=${action}]`);
  return { api, row, onRemoved, button };
}

describe("keptSummary", () => {
  it("gives the day it was downloaded and its size", () => {
    expect(keptSummary(kept, "en-GB")).toBe("8 December 2026, 5.4 GB");
  });
});

describe("KeptDownloadRow", () => {
  it("is hidden until something kept is found", async () => {
    const { row } = mount({ keptDownload: vi.fn(async () => null) });
    expect(row.root.hidden).toBe(true);
    expect(await row.load(iso)).toBeNull();
    expect(row.root.hidden).toBe(true);
  });

  it("says where the download is kept", async () => {
    const { row } = mount();
    expect(await row.load(iso)).toEqual(kept);
    expect(row.root.hidden).toBe(false);
    expect(row.root.querySelector("[data-field=kept-path]")?.textContent).toBe(
      `Kept at ${kept.path}`,
    );
  });

  it("shows it in its folder", async () => {
    const { row, api, button } = mount();
    await row.load(iso);
    button("show-kept")?.click();
    expect(api.showKeptDownload).toHaveBeenCalledWith(iso);
  });

  it("deletes it, hides, and tells the step", async () => {
    const { row, api, onRemoved, button } = mount();
    await row.load(iso);
    button("delete-kept")?.click();
    await flush();
    expect(api.removeKeptDownload).toHaveBeenCalledWith(iso);
    expect(row.root.hidden).toBe(true);
    expect(onRemoved).toHaveBeenCalledOnce();
  });

  it("says so when it could not be deleted, and stays", async () => {
    const { row, onRemoved, button } = mount({ removeKeptDownload: vi.fn(async () => false) });
    await row.load(iso);
    button("delete-kept")?.click();
    await flush();
    expect(row.root.hidden).toBe(false);
    expect(row.root.querySelector("[role=alert]")?.textContent).toContain(
      "Couldn't delete the download.",
    );
    expect(button("delete-kept")?.disabled).toBe(false);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("hides when the lookup fails or there is nothing to look up", async () => {
    const { row } = mount({
      keptDownload: vi.fn(async () => {
        throw new Error("no");
      }),
    });
    expect(await row.load(iso)).toBeNull();
    expect(row.root.hidden).toBe(true);
    expect(await row.load(null)).toBeNull();
  });

  it("ignores an answer that a later lookup has overtaken", async () => {
    let release: (k: KeptDownload | null) => void = () => {};
    const slow = new Promise<KeptDownload | null>((resolve) => {
      release = resolve;
    });
    const keptDownload = vi
      .fn<KeptDownloadApi["keptDownload"]>()
      .mockImplementationOnce(() => slow)
      .mockImplementationOnce(async () => null);
    const { row } = mount({ keptDownload });
    const first = row.load(iso);
    await row.load({ kind: "windows-iso", isoId: "win11-latest-fr-fr" });
    release(kept);
    expect(await first).toBeNull();
    expect(row.root.hidden).toBe(true);
  });
});
