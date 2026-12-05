// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { NetworkSettings } from "./NetworkSettings";

const q = <T extends Element>(root: Element, sel: string) => root.querySelector<T>(sel);
/** Query that asserts presence (non-null without a `!` assertion). */
const get = <T extends Element>(root: Element, sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`element not found: ${sel}`);
  return el;
};
function fire(el: Element, type: string): void {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

describe("NetworkSettings", () => {
  it("starts on DHCP (no static fields shown) when value is undefined", () => {
    const root = NetworkSettings({
      value: undefined,
      interfaces: ["wifi", "ethernet"],
      onChange: vi.fn(),
    });
    expect(q<HTMLInputElement>(root, "[data-toggle=static]")?.checked).toBe(false);
    expect(q(root, "[data-field=ip]")).toBeNull();
  });

  it("enabling static emits a config with defaults (first interface, prefix 24)", () => {
    const onChange = vi.fn();
    const root = NetworkSettings({ value: undefined, interfaces: ["wifi", "ethernet"], onChange });
    const toggle = get<HTMLInputElement>(root, "[data-toggle=static]");
    toggle.checked = true;
    fire(toggle, "change");
    expect(onChange).toHaveBeenCalledWith({ iface: "wifi", ip: "", prefix: 24 });
  });

  it("prefills prefix/gateway/dns from the infer capability on enable (ROG)", () => {
    const onChange = vi.fn();
    const root = NetworkSettings({
      value: undefined,
      interfaces: ["wifi"],
      infer: { prefix: 23, gateway: "10.0.0.1", dns: "10.0.0.1" },
      onChange,
    });
    const toggle = get<HTMLInputElement>(root, "[data-toggle=static]");
    toggle.checked = true;
    fire(toggle, "change");
    expect(onChange).toHaveBeenCalledWith({
      iface: "wifi",
      ip: "",
      prefix: 23,
      gateway: "10.0.0.1",
      dns: "10.0.0.1",
    });
  });

  it("editing the address emits the updated ip", () => {
    const onChange = vi.fn();
    const root = NetworkSettings({
      value: { iface: "wifi", ip: "", prefix: 24 },
      interfaces: ["wifi"],
      onChange,
    });
    const ip = get<HTMLInputElement>(root, "[data-field=ip]");
    ip.value = "192.168.1.50";
    fire(ip, "input");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ ip: "192.168.1.50" }));
  });

  it("turning static off returns to DHCP (undefined)", () => {
    const onChange = vi.fn();
    const root = NetworkSettings({
      value: { iface: "wifi", ip: "10.0.0.5", prefix: 24 },
      interfaces: ["wifi"],
      onChange,
    });
    const toggle = get<HTMLInputElement>(root, "[data-toggle=static]");
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    fire(toggle, "change");
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("only renders the interfaces the device offers", () => {
    const root = NetworkSettings({
      value: { iface: "wifi", ip: "", prefix: 24 },
      interfaces: ["wifi"],
      onChange: vi.fn(),
    });
    const opts = [...root.querySelectorAll("[data-field=iface] option")].map(
      (o) => (o as HTMLOptionElement).value,
    );
    expect(opts).toEqual(["wifi"]);
  });
});

describe("NetworkSettings: labels and validation (findings 13, 56)", () => {
  const type = (root: Element, field: string, text: string): HTMLInputElement => {
    const input = get<HTMLInputElement>(root, `[data-field=${field}]`);
    input.value = text;
    fire(input, "input");
    return input;
  };
  const errorOf = (input: HTMLInputElement): string => {
    const id = `${input.id}-error`;
    const node = input.closest(".form-field")?.querySelector<HTMLElement>(`#${id}`);
    return node && !node.hidden ? (node.textContent ?? "") : "";
  };
  const mount = (value = { iface: "wifi" as const, ip: "192.168.1.50", prefix: 24 }) => {
    const onChange = vi.fn();
    const onValidity = vi.fn();
    const root = NetworkSettings({ value, interfaces: ["wifi"], onChange, onValidity });
    return { root, onChange, onValidity };
  };

  it("gives the toggle and every field a real label", () => {
    const { root } = mount();
    expect(get(root, "[data-toggle=static]").closest("label")?.textContent).toContain("Static IP");
    for (const field of ["iface", "ip", "prefix", "gateway", "dns"]) {
      const control = get<HTMLElement>(root, `[data-field=${field}]`);
      expect(root.querySelector(`label[for="${control.id}"]`)?.textContent).not.toBe("");
    }
  });

  it("DHCP is always valid", () => {
    const root = NetworkSettings({ value: undefined, interfaces: ["wifi"], onChange: vi.fn() });
    expect(root.isValid()).toBe(true);
  });

  it("a complete static config is valid", () => {
    expect(mount().root.isValid()).toBe(true);
  });

  it("a blank address is invalid, but isn't nagged about until the field is left", () => {
    const { root } = mount({ iface: "wifi", ip: "", prefix: 24 });
    expect(root.isValid()).toBe(false);
    const ip = get<HTMLInputElement>(root, "[data-field=ip]");
    expect(errorOf(ip)).toBe("");
    fire(ip, "blur");
    expect(errorOf(ip)).toContain("Enter the address");
    expect(ip.getAttribute("aria-invalid")).toBe("true");
  });

  it("rejects an address that isn't IPv4, inline, and keeps what was typed", () => {
    const { root, onChange } = mount();
    for (const bad of ["192.168.1", "192.168.1.256", "192.168.01.5", "abc", "1.2.3.4.5"]) {
      const ip = type(root, "ip", bad);
      expect(errorOf(ip)).toContain("four numbers from 0 to 255");
      expect(root.isValid()).toBe(false);
      expect(ip.value).toBe(bad);
      // Never swapped for something else on its way to the caller.
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ ip: bad }));
    }
    const ok = type(root, "ip", "10.0.0.7");
    expect(errorOf(ok)).toBe("");
    expect(root.isValid()).toBe(true);
  });

  it("never turns a bad prefix into 24: it shows an error and emits nothing", () => {
    const { root, onChange } = mount({ iface: "wifi", ip: "10.0.0.7", prefix: 16 });
    for (const bad of ["0", "33", "abc", "2.5", "-1", ""]) {
      onChange.mockClear();
      const prefix = type(root, "prefix", bad);
      expect(root.isValid()).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
      expect(prefix.value).toBe(bad);
      fire(prefix, "blur");
      expect(errorOf(prefix)).toContain("whole number from 1 to 32");
    }
    const ok = type(root, "prefix", "23");
    expect(errorOf(ok)).toBe("");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefix: 23 }));
    expect(root.isValid()).toBe(true);
  });

  it("validates the gateway but lets it be blank", () => {
    const { root, onChange } = mount();
    const gw = type(root, "gateway", "router");
    expect(errorOf(gw)).toContain("router's address");
    expect(root.isValid()).toBe(false);
    type(root, "gateway", "192.168.1.1");
    expect(root.isValid()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ gateway: "192.168.1.1" }));
    type(root, "gateway", "");
    expect(root.isValid()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ gateway: undefined }));
  });

  it("validates each DNS server in the list, naming the bad one", () => {
    const { root } = mount();
    const dns = type(root, "dns", "1.1.1.1, dns.google");
    expect(errorOf(dns)).toContain("“dns.google” isn't an IP address");
    expect(root.isValid()).toBe(false);
    type(root, "dns", "1.1.1.1, 8.8.8.8");
    expect(errorOf(dns)).toBe("");
    expect(root.isValid()).toBe(true);
  });

  it("flags a loaded value that is already wrong", () => {
    const { root } = mount({ iface: "wifi", ip: "999.1.1.1", prefix: 24 });
    expect(errorOf(get<HTMLInputElement>(root, "[data-field=ip]"))).toContain("four numbers");
    expect(root.isValid()).toBe(false);
  });

  it("reports when validity changes", () => {
    const { root, onValidity } = mount();
    type(root, "ip", "nope");
    expect(onValidity).toHaveBeenLastCalledWith(false);
    type(root, "ip", "10.0.0.7");
    expect(onValidity).toHaveBeenLastCalledWith(true);
    expect(onValidity).toHaveBeenCalledTimes(2);
  });

  it("turning static off makes it valid again", () => {
    const { root } = mount({ iface: "wifi", ip: "", prefix: 24 });
    expect(root.isValid()).toBe(false);
    const toggle = get<HTMLInputElement>(root, "[data-toggle=static]");
    toggle.checked = false;
    fire(toggle, "change");
    expect(root.isValid()).toBe(true);
  });
});

describe("NetworkSettings: inferred values (ui-ux standard §3)", () => {
  const infer = { prefix: 23, gateway: "10.0.0.1", dns: "10.0.0.1" };
  const enable = (root: Element) => {
    const toggle = get<HTMLInputElement>(root, "[data-toggle=static]");
    toggle.checked = true;
    fire(toggle, "change");
  };

  it("shows what the platform worked out read-only, with an Edit reveal", () => {
    const root = NetworkSettings({
      value: undefined,
      interfaces: ["wifi"],
      infer,
      onChange: vi.fn(),
    });
    document.body.append(root);
    enable(root);
    const summary = get(root, "[data-field=inferred]");
    expect(summary.textContent).toContain("Prefix length 23, gateway 10.0.0.1, DNS 10.0.0.1");
    expect(summary.textContent).toContain("Worked out from this computer's network.");
    const hiddenField = (f: string) =>
      (get(root, `[data-field=${f}]`).closest(".form-field") as HTMLElement).hidden;
    expect(["prefix", "gateway", "dns"].map(hiddenField)).toEqual([true, true, true]);
    // The address is the one thing the user types.
    expect(hiddenField("ip")).toBe(false);
    get<HTMLButtonElement>(root, "[data-action=edit-inferred]").click();
    expect(root.querySelector("[data-field=inferred]")).toBeNull();
    expect(["prefix", "gateway", "dns"].map(hiddenField)).toEqual([false, false, false]);
    expect(document.activeElement).toBe(get(root, "[data-field=prefix]"));
    expect(get<HTMLInputElement>(root, "[data-field=gateway]").value).toBe("10.0.0.1");
    root.remove();
  });

  it("shows the fields outright once a value differs from what was inferred", () => {
    const root = NetworkSettings({
      value: { iface: "wifi", ip: "10.0.0.9", prefix: 24, gateway: "10.0.0.1", dns: "10.0.0.1" },
      interfaces: ["wifi"],
      infer,
      onChange: vi.fn(),
    });
    expect(root.querySelector("[data-field=inferred]")).toBeNull();
  });

  it("has no read-only summary on a device that can't infer", () => {
    const root = NetworkSettings({ value: undefined, interfaces: ["wifi"], onChange: vi.fn() });
    enable(root);
    expect(root.querySelector("[data-field=inferred]")).toBeNull();
  });
});
