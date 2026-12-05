import { el } from "../lib/dom";
import { uid } from "./Field";

export interface ChoiceOption {
  id: string;
  title: string;
  description?: string;
  /** A short tag under the title, e.g. "Recommended". */
  tag?: string;
  /** The option can't be chosen on this device. It stays in place, greyed out. */
  disabled?: boolean;
  /** Why it is disabled. Shown on its own line and read with the option. */
  reason?: string;
}

export interface ChoiceCardsOptions {
  /** The question the group answers, e.g. "Windows edition". */
  legend: string;
  options: readonly ChoiceOption[];
  /** The chosen option's id, or "" for none yet. */
  selected: string;
  onChange(id: string): void;
  /** The radio group name. Generated when omitted. */
  name?: string;
  /** Keep the legend for screen readers only (a heading above already says it). */
  hideLegend?: boolean;
}

export interface ChoiceCardsHandle {
  root: HTMLFieldSetElement;
  selected(): string;
  select(id: string): void;
}

/**
 * A single choice from a few options: native radios in a `<fieldset>` with a
 * `<legend>`, each option a label styled as a card. Arrow keys, grouping and the
 * group's name come from the browser; the chosen card shows its radio dot, so
 * selection never relies on colour alone.
 */
export function ChoiceCards(o: ChoiceCardsOptions): ChoiceCardsHandle {
  const root = el("fieldset", "choice-cards");
  const legend = el("legend", `choice-cards-legend${o.hideLegend ? " visually-hidden" : ""}`);
  legend.textContent = o.legend;
  const list = el("div", "choice-cards-list");
  root.append(legend, list);
  const name = o.name ?? uid("choice");
  let current = o.options.some((c) => c.id === o.selected && !c.disabled) ? o.selected : "";

  const radios = new Map<string, HTMLInputElement>();
  const render = (): void => {
    for (const [id, radio] of radios) {
      radio.checked = id === current;
      radio.closest(".choice-card")?.classList.toggle("is-sel", id === current);
    }
  };

  for (const choice of o.options) {
    const card = el("label", `choice-card${choice.disabled ? " is-disabled" : ""}`);
    const radio = el("input", "choice-card-radio");
    radio.type = "radio";
    radio.name = name;
    radio.value = choice.id;
    radio.disabled = Boolean(choice.disabled);
    radios.set(choice.id, radio);

    const text = el("span", "choice-card-text");
    text.append(el("span", "choice-card-title", choice.title));
    // The tag sits on its own line under the title, so a narrow card never
    // squeezes it against the name.
    if (choice.tag) text.append(el("span", "row-tag choice-card-tag", choice.tag));
    if (choice.description) text.append(el("span", "choice-card-desc", choice.description));
    if (choice.reason) {
      const reason = el("span", "choice-card-reason", choice.reason);
      reason.id = uid("choice-reason");
      radio.setAttribute("aria-describedby", reason.id);
      text.append(reason);
    }
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      current = choice.id;
      render();
      o.onChange(choice.id);
    });
    card.append(radio, text);
    list.append(card);
  }
  render();

  return {
    root,
    selected: () => current,
    select(id) {
      const radio = radios.get(id);
      if (!radio || radio.disabled) return;
      current = id;
      render();
    },
  };
}
