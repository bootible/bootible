import { el } from "../lib/dom";
import { withIcon } from "../lib/icons";

export interface FilePickOptions {
  id: string;
  /** What the file is for. Left out where the row it sits under already says. */
  label?: string;
  /** The chosen file's path, "" for none yet. */
  path: string;
  /** Shown while no file is chosen: what happens without one, as things stand
   *  when it is asked. */
  emptyHint(): string;
  /** Where the user gets the file, opened in the browser. */
  source?: { label: string; url: string };
  /** The button that picks a file, e.g. "Choose APK…". */
  chooseLabel: string;
  /** Ask for a file. Resolves null when the user cancelled. */
  browse(): Promise<string | null>;
  /** Remember the chosen file; "" clears it. */
  set(path: string): void;
  /** Where the file stands with the person's bootible account, in words ("" for
   *  nothing to say). Asked when the row is shown and after each change; it may
   *  send the file there, so the row says so while it waits. */
  account?(path: string): Promise<string>;
  /** Called after the file is chosen or cleared. */
  onChange?(): void;
}

/**
 * One file the user brings from this computer: where to get it, the file
 * chosen, and what happens without it. Used by the files section and under a
 * picker row for an app that installs from the person's own file.
 */
export function FilePick(o: FilePickOptions): HTMLElement {
  const row = el("div", "file-pick");
  row.dataset.file = o.id;
  const status = el("p", "file-pick-status");
  status.setAttribute("role", "status");
  const actions = el("div", "media-actions");
  const source = o.source;
  if (source) {
    const get = withIcon(el("button", "btn-ghost", source.label), "external-link", "after");
    get.type = "button";
    get.dataset.action = "get-file";
    get.addEventListener("click", () => void window.bootible?.openPath?.(source.url));
    actions.append(get);
  }
  const choose = el("button", "btn-ghost");
  choose.type = "button";
  choose.dataset.action = "choose-file";
  const clear = el("button", "btn-ghost", "Clear");
  clear.type = "button";
  clear.dataset.action = "clear-file";
  actions.append(choose, clear);

  const account = el("p", "form-hint file-pick-account");
  account.setAttribute("role", "status");
  let path = o.path;
  let asked = 0;
  const showAccount = (): void => {
    if (!o.account) return;
    const mine = ++asked;
    account.textContent = path ? "Saving to your bootible account…" : "";
    void o.account(path).then((words) => {
      // Only the answer to the latest question is shown.
      if (mine === asked) account.textContent = words;
    });
  };
  const show = (): void => {
    status.textContent = path || o.emptyHint();
    choose.textContent = path ? "Choose another…" : o.chooseLabel;
    clear.hidden = path === "";
    showAccount();
  };
  const set = (next: string): void => {
    path = next;
    o.set(next);
    show();
    o.onChange?.();
  };
  choose.addEventListener("click", () => {
    void (async () => {
      const picked = await o.browse();
      if (picked) set(picked);
    })();
  });
  clear.addEventListener("click", () => {
    set("");
    choose.focus();
  });
  show();
  if (o.label) row.append(el("p", "option-name", o.label));
  row.append(status, account, actions);
  return row;
}
