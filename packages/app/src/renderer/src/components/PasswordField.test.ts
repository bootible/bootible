// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { PasswordField } from "./PasswordField";

const get = <T extends Element>(r: Element, s: string): T => {
  const el = r.querySelector<T>(s);
  if (!el) throw new Error(`element not found: ${s}`);
  return el;
};
const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));

describe("PasswordField", () => {
  it("warns about plaintext-on-USB only when a password is typed and not deferred", () => {
    expect(
      PasswordField({
        value: "",
        deferred: false,
        onChange: vi.fn(),
        onDeferChange: vi.fn(),
      }).querySelector("[data-field=warning]"),
    ).toBeNull();
    expect(
      PasswordField({
        value: "hunter2",
        deferred: false,
        onChange: vi.fn(),
        onDeferChange: vi.fn(),
      }).querySelector("[data-field=warning]"),
    ).not.toBeNull();
  });

  it("hides the input + warning when deferred to the device", () => {
    const f = PasswordField({
      value: "hunter2",
      deferred: true,
      onChange: vi.fn(),
      onDeferChange: vi.fn(),
    });
    expect(get<HTMLInputElement>(f, "[data-field=password]").hidden).toBe(true);
    expect(f.querySelector("[data-field=warning]")).toBeNull();
  });

  it("emits the typed value", () => {
    const onChange = vi.fn();
    const f = PasswordField({ value: "", deferred: false, onChange, onDeferChange: vi.fn() });
    const input = get<HTMLInputElement>(f, "[data-field=password]");
    input.value = "secret";
    fire(input, "input");
    expect(onChange).toHaveBeenCalledWith("secret");
  });

  it("toggling defer emits onDeferChange", () => {
    const onDeferChange = vi.fn();
    const f = PasswordField({ value: "", deferred: false, onChange: vi.fn(), onDeferChange });
    const cb = get<HTMLInputElement>(f, "[data-field=defer]");
    cb.checked = true;
    fire(cb, "change");
    expect(onDeferChange).toHaveBeenCalledWith(true);
  });

  it("has a real label, defaulting to Password", () => {
    const f = PasswordField({ value: "", onChange: vi.fn() });
    const input = get<HTMLInputElement>(f, "[data-field=password]");
    expect(get<HTMLLabelElement>(f, "label.form-field-label").htmlFor).toBe(input.id);
    expect(get(f, "label.form-field-label").textContent).toBe("Password");
    const named = PasswordField({
      value: "",
      label: "Wi-Fi password",
      id: "wifi-pass",
      onChange: vi.fn(),
    });
    expect(get(named, "label.form-field-label").textContent).toBe("Wi-Fi password");
    expect(get<HTMLInputElement>(named, "[data-field=password]").id).toBe("wifi-pass");
  });

  it("reveals and hides the password with a named, pressed-state toggle", () => {
    const f = PasswordField({ value: "hunter2", onChange: vi.fn() });
    const input = get<HTMLInputElement>(f, "[data-field=password]");
    const btn = get<HTMLButtonElement>(f, "[data-action=reveal]");
    expect(input.type).toBe("password");
    expect(btn.getAttribute("aria-label")).toBe("Show password");
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.querySelector(".icon-eye")).not.toBeNull();
    btn.click();
    expect(input.type).toBe("text");
    expect(btn.getAttribute("aria-label")).toBe("Hide password");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.querySelector(".icon-eye-off")).not.toBeNull();
    btn.click();
    expect(input.type).toBe("password");
    expect(input.value).toBe("hunter2");
  });

  it("shows the plaintext warning as soon as something is typed, and drops it when cleared", () => {
    const f = PasswordField({ value: "", onChange: vi.fn() });
    const input = get<HTMLInputElement>(f, "[data-field=password]");
    input.value = "s";
    fire(input, "input");
    const warn = get(f, "[data-field=warning]");
    expect(warn.classList.contains("status-warning")).toBe(true);
    expect(warn.querySelector("svg")).not.toBeNull();
    expect(warn.textContent).toContain("plaintext");
    input.value = "";
    fire(input, "input");
    expect(f.querySelector("[data-field=warning]")).toBeNull();
  });

  it("can word the warning for its media, or drop it where the secret stays on this PC", () => {
    const worded = PasswordField({
      value: "x",
      plaintextWarning: "Saved in plaintext on the SD card.",
      onChange: vi.fn(),
    });
    expect(get(worded, "[data-field=warning]").textContent).toBe(
      "Saved in plaintext on the SD card.",
    );
    const none = PasswordField({ value: "x", plaintextWarning: false, onChange: vi.fn() });
    expect(none.querySelector("[data-field=warning]")).toBeNull();
  });

  it("offers the defer choice only where the caller supports it, as a labelled row", () => {
    expect(
      PasswordField({ value: "", onChange: vi.fn() }).querySelector("[data-field=defer]"),
    ).toBeNull();
    const f = PasswordField({
      value: "",
      deferLabel: "Set the Sunshine password on the device during setup instead",
      onChange: vi.fn(),
      onDeferChange: vi.fn(),
    });
    const cb = get<HTMLInputElement>(f, "[data-field=defer]");
    expect(cb.closest("label")?.textContent).toBe(
      "Set the Sunshine password on the device during setup instead",
    );
  });
});
