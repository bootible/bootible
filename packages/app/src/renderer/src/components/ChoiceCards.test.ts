// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChoiceCards } from "./ChoiceCards";

const options = [
  { id: "home", title: "Home", description: "What most handhelds ship with." },
  { id: "pro", title: "Pro", description: "Adds Remote Desktop.", tag: "Recommended" },
  { id: "ltsc", title: "LTSC", disabled: true, reason: "Needs a volume licence." },
];

function mount(selected = "home") {
  const onChange = vi.fn();
  const cards = ChoiceCards({ legend: "Windows edition", options, selected, onChange });
  document.body.append(cards.root);
  const radios = [...cards.root.querySelectorAll<HTMLInputElement>("input[type=radio]")];
  return { cards, radios, onChange };
}

afterEach(() => document.body.replaceChildren());

describe("ChoiceCards", () => {
  it("is a fieldset with a legend and one native radio per option, in one group", () => {
    const { cards, radios } = mount();
    expect(cards.root.tagName).toBe("FIELDSET");
    expect(cards.root.querySelector("legend")?.textContent).toBe("Windows edition");
    expect(radios).toHaveLength(3);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(radios[0]?.name).not.toBe("");
  });

  it("each option is a label holding its radio, title, description and tag", () => {
    const { radios } = mount();
    const card = radios[1]?.closest("label");
    expect(card).not.toBeNull();
    expect(card?.querySelector(".choice-card-title")?.textContent).toContain("Pro");
    expect(card?.querySelector(".row-tag")?.textContent).toBe("Recommended");
    expect(card?.querySelector(".choice-card-desc")?.textContent).toBe("Adds Remote Desktop.");
  });

  it("the tag has its own line: after the title, before the description", () => {
    const { radios } = mount();
    const text = radios[1]?.closest("label")?.querySelector(".choice-card-text");
    expect([...(text?.children ?? [])].map((node) => node.className)).toEqual([
      "choice-card-title",
      "row-tag choice-card-tag",
      "choice-card-desc",
    ]);
    // The title is the name alone, so a narrow card can't squeeze the tag into it.
    expect(text?.querySelector(".choice-card-title")?.textContent).toBe("Pro");
  });

  it("marks the selected option with its checked radio, not colour alone", () => {
    const { radios, cards } = mount("pro");
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
    expect(radios[1]?.closest("label")?.classList.contains("is-sel")).toBe(true);
    expect(cards.selected()).toBe("pro");
  });

  it("choosing an option reports it and moves the selection", () => {
    const { radios, onChange, cards } = mount();
    radios[1]?.click();
    expect(onChange).toHaveBeenCalledWith("pro");
    expect(cards.selected()).toBe("pro");
    expect(radios[0]?.closest("label")?.classList.contains("is-sel")).toBe(false);
    expect(radios[1]?.closest("label")?.classList.contains("is-sel")).toBe(true);
  });

  it("a disabled option can't be chosen and reads its reason", () => {
    const { radios, onChange, cards } = mount();
    const ltsc = radios[2] as HTMLInputElement;
    expect(ltsc.disabled).toBe(true);
    const reason = cards.root.querySelector(".choice-card-reason");
    expect(reason?.textContent).toBe("Needs a volume licence.");
    expect(ltsc.getAttribute("aria-describedby")).toBe(reason?.id);
    ltsc.click();
    expect(onChange).not.toHaveBeenCalled();
    cards.select("ltsc");
    expect(cards.selected()).toBe("home");
  });

  it("starts with nothing chosen when the selection is unknown or disabled", () => {
    expect(mount("").radios.some((r) => r.checked)).toBe(false);
    document.body.replaceChildren();
    expect(mount("ltsc").cards.selected()).toBe("");
  });

  it("select() moves the selection without reporting it", () => {
    const { cards, radios, onChange } = mount();
    cards.select("pro");
    expect(radios[1]?.checked).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("two groups don't share a radio name", () => {
    const a = mount().radios[0]?.name;
    const b = mount().radios[0]?.name;
    expect(a).not.toBe(b);
  });
});
