import { el } from "../lib/dom";
import { uid } from "./Field";

/** A full-width config section: an `<h2>` title (with an optional "· N" count)
 *  over a 2-column grid of rows, exposed as a region named by its title. Picker
 *  rows and `.span-all` fields span both columns. Shared by the ROG customise
 *  screen and the Deck config/setup screens so the page shape is identical
 *  across devices. */
export function Section(title: string, rows: HTMLElement[], count?: number): HTMLElement {
  const sec = el("section", "config-section");
  const head = el("h2", "section-head");
  // The count is a visual tally; the region is named by the title alone.
  const name = el("span", "section-name", title);
  name.id = uid("section-title");
  head.append(name);
  if (count !== undefined) head.append(el("span", "section-count", ` · ${count}`));
  sec.setAttribute("aria-labelledby", name.id);
  const grid = el("div", "section-rows");
  grid.append(...rows);
  sec.append(head, grid);
  return sec;
}
