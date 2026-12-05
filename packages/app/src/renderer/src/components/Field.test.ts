// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Field, textInput } from "./Field";

describe("Field", () => {
  it("names the control with a real label", () => {
    const f = Field({ label: "Device name", control: textInput() });
    const label = f.root.querySelector("label");
    expect(label?.textContent).toBe("Device name");
    expect(f.control.id).not.toBe("");
    expect(label?.htmlFor).toBe(f.control.id);
  });

  it("keeps the control's own id, or takes the one it is given", () => {
    const own = textInput();
    own.id = "acct-user";
    expect(Field({ label: "Username", control: own }).control.id).toBe("acct-user");
    expect(Field({ label: "Username", control: textInput(), id: "given" }).control.id).toBe(
      "given",
    );
  });

  it("gives two fields different ids", () => {
    const a = Field({ label: "A", control: textInput() });
    const b = Field({ label: "B", control: textInput() });
    expect(a.control.id).not.toBe(b.control.id);
  });

  it("links help text to the control", () => {
    const f = Field({ label: "Prefix", control: textInput(), help: "24 for most home networks." });
    const help = f.root.querySelector(".form-field-help");
    expect(help?.textContent).toBe("24 for most home networks.");
    expect(f.control.getAttribute("aria-describedby")).toBe(help?.id);
    expect(f.control.hasAttribute("aria-invalid")).toBe(false);
  });

  it("shows an error, marks the control invalid and describes it by help and error", () => {
    const f = Field({ label: "IP address", control: textInput(), help: "Like 192.168.1.50." });
    const error = f.root.querySelector<HTMLElement>(".form-field-error");
    expect(error?.hidden).toBe(true);
    f.setError("Enter four numbers from 0 to 255.");
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe("Enter four numbers from 0 to 255.");
    expect(error?.querySelector("svg")).not.toBeNull(); // never colour alone
    expect(f.control.getAttribute("aria-invalid")).toBe("true");
    expect(f.control.getAttribute("aria-describedby")).toBe(
      `${f.control.id}-help ${f.control.id}-error`,
    );
    expect(f.error()).toBe("Enter four numbers from 0 to 255.");
  });

  it("clears the error with null", () => {
    const f = Field({ label: "IP address", control: textInput(), error: "Bad." });
    expect(f.control.getAttribute("aria-invalid")).toBe("true");
    f.setError(null);
    expect(f.control.hasAttribute("aria-invalid")).toBe(false);
    expect(f.control.hasAttribute("aria-describedby")).toBe(false);
    expect(f.root.querySelector<HTMLElement>(".form-field-error")?.hidden).toBe(true);
    expect(f.error()).toBeNull();
  });

  it("places adornments beside the control", () => {
    const btn = document.createElement("button");
    const f = Field({ label: "Password", control: textInput("password"), adornments: [btn] });
    expect(f.root.querySelector(".form-field-control")?.contains(btn)).toBe(true);
  });
});
