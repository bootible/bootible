import { el } from "../lib/dom";

/**
 * A warning for saved Decky plugins the store no longer lists. They aren't in the
 * picker, so without this they'd stay selected, unseen, and fail on the Deck
 * ("plugin not found") and in Verify. "Remove them" drops them from the
 * selection; the caller saves that with the profile as usual.
 */
export function MissingPluginsNotice(names: readonly string[], onRemove: () => void): HTMLElement {
  const root = el("div", "cz-warn missing-plugins");
  root.setAttribute("role", "status");
  const one = names.length === 1;
  root.append(
    el(
      "span",
      "missing-plugins-text",
      `${one ? "1 saved plugin isn't" : `${names.length} saved plugins aren't`} in the Decky store any more, so ${one ? "it" : "they"} won't install: ${names.join(", ")}.`,
    ),
  );
  const btn = el(
    "button",
    "btn-ghost missing-plugins-remove",
    one ? "Remove it" : "Remove them",
  ) as HTMLButtonElement;
  btn.type = "button";
  btn.addEventListener("click", () => {
    onRemove();
    root.remove();
  });
  root.append(btn);
  return root;
}
