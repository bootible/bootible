// @vitest-environment jsdom
import type { KeptItem } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { showKeptDownloads } from "./kept-downloads";

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => document.body.replaceChildren());

const item = (label: string, isoId: string): KeptItem => ({
  label,
  ref: { kind: "windows-iso", isoId },
  path: `/downloads/${isoId}.iso`,
  sizeBytes: 5.6 * 1024 ** 3,
  savedAt: "2026-12-17T00:00:00.000Z",
});

async function mount(kept: KeptItem[], removes = true) {
  const host = document.createElement("section");
  host.hidden = true;
  document.body.append(host);
  let items = kept;
  const api = {
    keptDownloads: vi.fn(async () => items),
    showKeptDownload: vi.fn(async () => {}),
    removeKeptDownload: vi.fn(async (ref: KeptItem["ref"]) => {
      if (removes) items = items.filter((i) => i.ref !== ref);
      return removes;
    }),
  };
  await showKeptDownloads(host, api);
  const press = (name: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)?.click();
  return { host, api, press };
}

describe("showKeptDownloads", () => {
  it("shows nothing when nothing is kept", async () => {
    const { host } = await mount([]);
    expect(host.hidden).toBe(true);
    expect(host.childElementCount).toBe(0);
  });

  it("names each download and deletes the one asked for", async () => {
    const { host, api, press } = await mount([
      item("Windows 11, English (United Kingdom)", "win11-latest-en-gb"),
      item("Windows 11, French", "win11-latest-fr-fr"),
    ]);
    expect(host.hidden).toBe(false);
    expect(host.textContent).toContain("Windows 11, French");
    press("Delete: Windows 11, French");
    await flush();
    expect(api.removeKeptDownload).toHaveBeenCalledWith({
      kind: "windows-iso",
      isoId: "win11-latest-fr-fr",
    });
    expect(host.textContent).not.toContain("French");
    expect(host.textContent).toContain("United Kingdom");
    expect(document.activeElement?.id).toBe("kept-downloads-title");
  });

  it("hides itself once the last one is deleted", async () => {
    const { host, press } = await mount([item("Windows 11, French", "win11-latest-fr-fr")]);
    press("Delete: Windows 11, French");
    await flush();
    expect(host.hidden).toBe(true);
  });

  it("says so when a download can't be deleted, and leaves it listed", async () => {
    const { host, press } = await mount([item("Windows 11, French", "win11-latest-fr-fr")], false);
    press("Delete: Windows 11, French");
    await flush();
    expect(host.textContent).toContain("Couldn't delete the download");
    expect(host.textContent).toContain("Windows 11, French");
  });
});
