// @vitest-environment jsdom
import type { DeviceVerifyResult } from "@bootible/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeviceReach } from "./DeviceReach";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ok: DeviceVerifyResult = {
  reachable: true,
  output: "",
  checks: [{ status: "pass", id: "hostname", label: "Computer name", detail: "" }],
  summary: { pass: 1, fail: 0, skip: 0, total: 1 },
};

function mount(onVerify = vi.fn(async () => ok), onFindDevice?: () => void) {
  const root = DeviceReach({ onVerify, onFindDevice, userPlaceholder: "account, e.g. deck" });
  document.body.append(root);
  const get = <T extends Element>(sel: string) => root.querySelector<T>(sel) as T;
  const user = get<HTMLInputElement>("[data-field=user]");
  const address = get<HTMLInputElement>("[data-field=address]");
  const form = get<HTMLFormElement>("form");
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  const errorOf = (input: HTMLInputElement) => {
    const node = root.querySelector<HTMLElement>(`#${input.id}-error`);
    return node && !node.hidden ? node.textContent : "";
  };
  return { root, get, user, address, form, submit, errorOf, onVerify };
}

afterEach(() => document.body.replaceChildren());

describe("DeviceReach", () => {
  it("is a real form with labelled fields and a submit button", () => {
    const m = mount();
    expect(m.root.querySelector(`label[for="${m.user.id}"]`)?.textContent).toBe("Account name");
    expect(m.root.querySelector(`label[for="${m.address.id}"]`)?.textContent).toBe(
      "Device address",
    );
    const btn = m.get<HTMLButtonElement>("form button");
    expect(btn.type).toBe("submit");
    expect(btn.textContent).toBe("Verify");
    expect(btn.querySelector(".icon-arrow-right")).not.toBeNull();
    expect(m.root.textContent).not.toContain("→");
  });

  it("starts filled in with what the app already knows", () => {
    const root = DeviceReach({ onVerify: vi.fn(async () => ok), user: "deck", address: "deck-lr" });
    expect(root.querySelector<HTMLInputElement>("[data-field=user]")?.value).toBe("deck");
    expect(root.querySelector<HTMLInputElement>("[data-field=address]")?.value).toBe("deck-lr");
  });

  it("submitting the form (Enter in a field) verifies the address as that account", async () => {
    const m = mount();
    m.user.value = " deck ";
    m.address.value = " 10.0.0.5 ";
    m.submit();
    expect(m.get<HTMLElement>(".device-reach-status").textContent).toContain(
      "Reaching deck@10.0.0.5",
    );
    expect(m.get<HTMLButtonElement>("form button").disabled).toBe(true);
    await tick();
    expect(m.onVerify).toHaveBeenCalledWith("10.0.0.5", "deck");
    expect(m.get<HTMLElement>(".device-reach-report").textContent).toContain("All 1 checks passed");
    expect(m.get<HTMLElement>(".device-reach-status").textContent).toBe("");
    expect(m.get<HTMLButtonElement>("form button").disabled).toBe(false);
  });

  it("the submit event is cancelled, so the window never navigates", () => {
    const m = mount();
    const event = new Event("submit", { bubbles: true, cancelable: true });
    m.form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("names what is missing on the field itself and focuses it", () => {
    const m = mount();
    m.submit();
    expect(m.errorOf(m.user)).toBe("Enter the account the device signs in as.");
    expect(m.errorOf(m.address)).toContain("Enter the device's IP");
    expect(m.user.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(m.user);
    expect(m.onVerify).not.toHaveBeenCalled();
    m.user.value = "deck";
    m.submit();
    expect(m.errorOf(m.user)).toBe("");
    expect(document.activeElement).toBe(m.address);
  });

  it("has a live status line", () => {
    const m = mount();
    const status = m.get<HTMLElement>(".device-reach-status");
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
  });

  it("shows a failed check as an error with what to do, not the raw exception", async () => {
    const m = mount(
      vi.fn(async () => {
        throw new Error("Error invoking remote method 'verify': ECONNREFUSED");
      }),
    );
    m.user.value = "deck";
    m.address.value = "10.0.0.5";
    m.submit();
    await tick();
    const error = m.get<HTMLElement>(".device-reach-status .status-error");
    expect(error.textContent).toContain("Couldn't check 10.0.0.5.");
    expect(error.querySelector("svg")).not.toBeNull();
    expect(m.root.textContent).not.toContain("ECONNREFUSED");
    expect(m.get<HTMLButtonElement>("form button").disabled).toBe(false);
  });

  it("ignores a second submit while one is running", async () => {
    const m = mount();
    m.user.value = "deck";
    m.address.value = "10.0.0.5";
    m.submit();
    m.submit();
    await tick();
    expect(m.onVerify).toHaveBeenCalledOnce();
  });

  it("offers Find my device only when the host supports it", () => {
    expect(mount().root.textContent).not.toContain("Find my device");
    const onFind = vi.fn();
    const m = mount(undefined, onFind);
    const find = [...m.root.querySelectorAll("button")].find(
      (b) => b.textContent === "Find my device",
    );
    find?.click();
    expect(onFind).toHaveBeenCalledOnce();
  });

  describe("with something to suggest the account name from", () => {
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    function mountWithSource(value = "", user = "") {
      const set = vi.fn();
      const root = DeviceReach({
        onVerify: vi.fn(async () => ok),
        user,
        userSource: {
          label: "Microsoft account email",
          help: "Fills in the account name.",
          value,
          set,
          suggest: (typed) => (typed.includes("@") ? typed.slice(0, 3) : null),
        },
      });
      document.body.append(root);
      const source = root.querySelector<HTMLInputElement>("[data-field=user-source]");
      const name = root.querySelector<HTMLInputElement>("[data-field=user]");
      if (!source || !name) throw new Error("fields missing");
      return { root, source, name, set };
    }

    it("has no such field unless the device needs one", () => {
      expect(mount().root.querySelector("[data-field=user-source]")).toBeNull();
    });

    it("is a labelled email field, before the account name", () => {
      const m = mountWithSource();
      expect(m.root.querySelector(`label[for="${m.source.id}"]`)?.textContent).toBe(
        "Microsoft account email",
      );
      expect(m.source.type).toBe("email");
      const fields = [...m.root.querySelectorAll<HTMLInputElement>("form input")];
      expect(fields.indexOf(m.source)).toBeLessThan(fields.indexOf(m.name));
      expect(m.name.getAttribute("aria-describedby")).toBeTruthy();
    });

    it("fills in the account name as the email is typed, and records the email", () => {
      const m = mountWithSource();
      type(m.source, "doc");
      expect(m.name.value).toBe("");
      type(m.source, "doc@live.com");
      expect(m.name.value).toBe("doc");
      expect(m.set).toHaveBeenLastCalledWith("doc@live.com");
      type(m.source, "sam@live.com");
      expect(m.name.value).toBe("sam");
      type(m.source, "sam");
      expect(m.name.value).toBe("");
    });

    it("leaves a name the user typed alone", () => {
      const m = mountWithSource();
      type(m.source, "doc@live.com");
      m.name.value = "docjo_000";
      type(m.source, "sam@live.com");
      expect(m.name.value).toBe("docjo_000");
    });

    it("starts from the email typed last time", () => {
      const m = mountWithSource("doc@live.com");
      expect(m.source.value).toBe("doc@live.com");
      expect(m.name.value).toBe("doc");
    });

    it("does not replace a name the app already knows", () => {
      expect(mountWithSource("doc@live.com", "gavin").name.value).toBe("gavin");
    });
  });
});
