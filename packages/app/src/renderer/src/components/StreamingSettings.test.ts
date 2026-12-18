// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { StreamingSettings } from "./StreamingSettings";

const get = <T extends Element>(r: Element, s: string): T => {
  const el = r.querySelector<T>(s);
  if (!el) throw new Error(`element not found: ${s}`);
  return el;
};
const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));
const base = { sunshineEnabled: false, moonlight: false };

describe("StreamingSettings", () => {
  it("shows Sunshine credentials only when Sunshine is enabled", () => {
    expect(
      StreamingSettings({ value: base, onChange: vi.fn() }).querySelector(
        "[data-field=sunshine-user]",
      ),
    ).toBeNull();
    expect(
      StreamingSettings({
        value: { ...base, sunshineEnabled: true },
        onChange: vi.fn(),
      }).querySelector("[data-field=sunshine-user]"),
    ).not.toBeNull();
  });

  it("toggling Sunshine + Moonlight emits the change", () => {
    const onChange = vi.fn();
    const root = StreamingSettings({ value: base, onChange });
    const sun = get<HTMLInputElement>(root, "[data-toggle=sunshine]");
    sun.checked = true;
    fire(sun, "change");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sunshineEnabled: true }));
    const moon = get<HTMLInputElement>(root, "[data-toggle=moonlight]");
    moon.checked = true;
    fire(moon, "change");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ moonlight: true }));
  });

  it("hides the host toggles unless showHost is set", () => {
    const on = { ...base, sunshineEnabled: true, moonlight: true };
    const noHost = StreamingSettings({ value: on, onChange: vi.fn() });
    expect(noHost.querySelector("[data-toggle=sunshine-host]")).toBeNull();
    expect(noHost.querySelector("[data-toggle=moonlight-host]")).toBeNull();
    const withHost = StreamingSettings({ value: on, showHost: true, onChange: vi.fn() });
    expect(withHost.querySelector("[data-toggle=sunshine-host]")).not.toBeNull();
    expect(withHost.querySelector("[data-toggle=moonlight-host]")).not.toBeNull();
  });

  it("offers the computer Moonlight when the device streams", () => {
    const root = StreamingSettings({
      value: { ...base, sunshineEnabled: true, moonlight: false },
      showHost: true,
      onChange: vi.fn(),
    });
    expect(root.querySelector("[data-toggle=moonlight-host]")).not.toBeNull();
    expect(root.querySelector("[data-toggle=sunshine-host]")).toBeNull();
  });

  it("offers the computer Sunshine when the device plays streams", () => {
    const root = StreamingSettings({
      value: { ...base, sunshineEnabled: false, moonlight: true },
      showHost: true,
      onChange: vi.fn(),
    });
    expect(root.querySelector("[data-toggle=sunshine-host]")).not.toBeNull();
    expect(root.querySelector("[data-toggle=moonlight-host]")).toBeNull();
  });

  it("toggling a host option emits the change", () => {
    const onChange = vi.fn();
    const root = StreamingSettings({
      value: { ...base, moonlight: true },
      showHost: true,
      onChange,
    });
    const host = get<HTMLInputElement>(root, "[data-toggle=sunshine-host]");
    host.checked = true;
    fire(host, "change");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sunshineHost: true }));
  });

  it("deferring the password clears it and sets the prompt flag", () => {
    const onChange = vi.fn();
    const root = StreamingSettings({
      value: { ...base, sunshineEnabled: true, sunshinePass: "secret" },
      onChange,
    });
    const defer = get<HTMLInputElement>(root, "[data-field=defer]");
    defer.checked = true;
    fire(defer, "change");
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ sunshinePromptPass: true, sunshinePass: undefined }),
    );
  });
});

describe("StreamingSettings: labelled by role, not product (ui-ux standard §3)", () => {
  const on = { sunshineEnabled: true, moonlight: true };
  const labelOf = (root: Element, toggle: string) =>
    get(root, `[data-toggle=${toggle}]`).closest("label")?.querySelector(".option-name")
      ?.textContent;

  it("names the two device roles by what they do", () => {
    const root = StreamingSettings({ value: on, onChange: vi.fn() });
    expect(labelOf(root, "sunshine")).toBe("Stream from this device");
    expect(labelOf(root, "moonlight")).toBe("Play streams on this device");
    // The product is still named, in the description.
    expect(get(root, "[data-toggle=sunshine]").closest("label")?.textContent).toContain("Sunshine");
    expect(get(root, "[data-toggle=moonlight]").closest("label")?.textContent).toContain(
      "Moonlight",
    );
  });

  it("puts the Sunshine sign-in beneath its toggle, with labelled fields", () => {
    const root = StreamingSettings({ value: on, onChange: vi.fn() });
    const creds = get(root, ".streaming-credentials");
    const sunshine = get(root, "[data-toggle=sunshine]").closest(".option-row") as Element;
    const moonlight = get(root, "[data-toggle=moonlight]").closest(".option-row") as Element;
    expect(sunshine.nextElementSibling).toBe(creds);
    expect(creds.nextElementSibling).toBe(moonlight);
    const user = get<HTMLInputElement>(creds, "[data-field=sunshine-user]");
    const pass = get<HTMLInputElement>(creds, "[data-field=password]");
    expect(creds.querySelector(`label[for="${user.id}"]`)?.textContent).toBe(
      "Sunshine username (optional)",
    );
    expect(creds.querySelector(`label[for="${pass.id}"]`)?.textContent).toBe(
      "Sunshine password (optional)",
    );
  });

  it("groups the host options under “Also install on this computer”", () => {
    const root = StreamingSettings({ value: on, showHost: true, onChange: vi.fn() });
    const group = get(root, "fieldset.streaming-host");
    expect(get(group, "legend").textContent).toBe("Also install on this computer");
    expect(group.contains(get(root, "[data-toggle=sunshine-host]"))).toBe(true);
    expect(group.contains(get(root, "[data-toggle=moonlight-host]"))).toBe(true);
    expect(labelOf(root, "sunshine-host")).toBe("Sunshine");
    expect(labelOf(root, "moonlight-host")).toBe("Moonlight");
  });

  it("has no host group when neither service is on", () => {
    const root = StreamingSettings({ value: base, showHost: true, onChange: vi.fn() });
    expect(root.querySelector(".streaming-host")).toBeNull();
  });

  it("keeps the data shape unchanged", () => {
    const onChange = vi.fn();
    const root = StreamingSettings({ value: on, showHost: true, onChange });
    const host = get<HTMLInputElement>(root, "[data-toggle=moonlight-host]");
    host.checked = true;
    fire(host, "change");
    expect(onChange).toHaveBeenLastCalledWith({
      sunshineEnabled: true,
      moonlight: true,
      moonlightHost: true,
    });
  });

  it("asks which server starts with Windows only when Apollo is picked too", () => {
    const sunshineOn = { ...base, sunshineEnabled: true };
    expect(
      StreamingSettings({ value: sunshineOn, onChange: vi.fn() }).querySelector(
        "[data-field=starts-with-windows]",
      ),
    ).toBeNull();
    expect(
      StreamingSettings({ value: base, alsoApollo: true, onChange: vi.fn() }).querySelector(
        "[data-field=starts-with-windows]",
      ),
    ).toBeNull();

    const onChange = vi.fn();
    const root = StreamingSettings({ value: sunshineOn, alsoApollo: true, onChange });
    const group = get<HTMLElement>(root, "[data-field=starts-with-windows]");
    expect(group.querySelector("legend")?.textContent).toBe("Starts with Windows");
    const radios = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(radios.map((r) => r.value)).toEqual(["sunshine", "apollo"]);
    expect(radios[0]?.checked).toBe(true);
    const pick = get<HTMLInputElement>(group, "input[value=apollo]");
    pick.checked = true;
    fire(pick, "change");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ startsWithWindows: "apollo" }),
    );
  });
});
