import { el } from "../lib/dom";
import { icon } from "../lib/icons";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** The focusable control nearest to `node` that isn't inside it: the next one
 *  in the document, or failing that the previous. */
function focusNeighbour(node: HTMLElement): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (candidate) => !node.contains(candidate) && !candidate.hidden,
  );
  const after = all.find(
    (candidate) => node.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  return after ?? all[all.length - 1] ?? null;
}

/**
 * A warning for saved Decky plugins the store no longer lists. They aren't in the
 * picker, so without this they'd stay selected, unseen, and fail on the Deck
 * ("plugin not found") and in Verify. "Remove them" drops them from the
 * selection; the caller saves that with the profile as usual. The notice then
 * takes itself away, first handing focus to the control beside it so keyboard
 * focus isn't lost with the button.
 */
export function MissingPluginsNotice(names: readonly string[], onRemove: () => void): HTMLElement {
  const root = el("div", "option-warning missing-plugins");
  root.setAttribute("role", "status");
  const one = names.length === 1;
  root.append(
    icon("warning"),
    el(
      "span",
      "missing-plugins-text",
      `${one ? "1 saved plugin isn't" : `${names.length} saved plugins aren't`} in the Decky store any more, so ${one ? "it" : "they"} won't install: ${names.join(", ")}.`,
    ),
  );
  const btn = el("button", "btn-ghost missing-plugins-remove", one ? "Remove it" : "Remove them");
  btn.type = "button";
  btn.addEventListener("click", () => {
    onRemove();
    focusNeighbour(root)?.focus();
    root.remove();
  });
  root.append(btn);
  return root;
}
