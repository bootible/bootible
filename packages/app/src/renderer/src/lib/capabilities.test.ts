// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import "../features/wizard/sections";
import { assemble, type Capabilities, type ScreenContext } from "./capabilities";

const ctx: ScreenContext = { changed: () => {}, rerender: () => {}, openPicker: () => {} };

const deviceName: Capabilities["deviceName"] = {
  value: "",
  set: () => {},
  placeholder: "my-handheld",
  help: "Its name on your network.",
};
const remoteAccess: Capabilities["remoteAccess"] = {
  options: () => [{ id: "rdp", label: "Remote Desktop", desc: "From another PC.", enabled: false }],
  toggle: () => {},
};

describe("the capability registry", () => {
  it("assembles only what the device declared, in the fixed order", () => {
    // Declared out of order: the screen's order wins, not the adapter's.
    const handles = assemble("access", { remoteAccess, deviceName }, ctx);
    expect(handles.map((h) => h.root.dataset.capability)).toEqual(["deviceName", "remoteAccess"]);
  });

  it("a capability the device lacks leaves no trace", () => {
    const handles = assemble("access", { deviceName }, ctx);
    expect(handles).toHaveLength(1);
    expect(assemble("configure", { deviceName }, ctx)).toHaveLength(0);
  });

  it("a section with nothing to show right now is left out", () => {
    // No browser among the picked apps: there is no default browser to choose.
    const handles = assemble(
      "access",
      { defaultBrowser: { selectedApps: [], value: undefined, set: () => {} } },
      ctx,
    );
    expect(handles).toHaveLength(0);
  });
});
