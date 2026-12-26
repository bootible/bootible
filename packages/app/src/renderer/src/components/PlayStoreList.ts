import type { OpResult, PlayStoreApp, StoreCheckResult, UserError } from "@bootible/core";
import { el } from "../lib/dom";
import { icon } from "../lib/icons";
import { ErrorNote } from "./ErrorNote";

/** How often the device is asked what is installed, once a page has been opened. */
const CHECK_EVERY_MS = 3000;
/** How long after the last Install press it keeps asking: past this the person
 *  has most likely unplugged it or gone to do something else. */
const CHECK_FOR_MS = 10 * 60_000;

const CHECK_FAILED: UserError = {
  message: "Couldn't check the device. Make sure it is unlocked and still plugged in.",
};

export interface PlayStoreListOptions {
  /** The device's own name, as the steps call it. */
  device(): string;
  /** Open this app's Play Store page on the device. */
  open(appId: string): Promise<OpResult>;
  /** Which of the catalog's Play Store apps are on the device. */
  check(): Promise<StoreCheckResult>;
}

export interface PlayStoreListHandle {
  root: HTMLElement;
  /** Show the list with these apps. Rows already on screen are kept. */
  show(apps: readonly PlayStoreApp[]): void;
  hide(): void;
  readonly shown: boolean;
}

interface Row {
  app: PlayStoreApp;
  opened: boolean;
  item: HTMLLIElement;
  mark: HTMLElement;
  reason: HTMLElement;
  button: HTMLButtonElement;
  skip: HTMLButtonElement;
}

/**
 * The apps only the Play Store has, at the end of a setup. Google lets nothing
 * else install them, so each has an Install button that opens its page on the
 * device, where the person taps Install; it is ticked here once it is there.
 * Nothing opens by itself, the order is the person's, and Skip leaves one out:
 * the list is finished when each app is installed or skipped.
 */
export function PlayStoreList(o: PlayStoreListOptions): PlayStoreListHandle {
  const root = el("section", "media-step store-apps");
  root.hidden = true;
  const title = el("h2", "media-step-label", "4. Finish in the Play Store");
  title.tabIndex = -1;
  const note = el("p", "store-note");
  const count = el("p", "store-count");
  count.setAttribute("role", "status");
  count.setAttribute("aria-live", "polite");
  const problem = el("div", "store-problem");
  const list = el("ul", "step-list");
  list.setAttribute("aria-label", "Apps from the Play Store");
  root.append(title, note, count, problem, list);

  const rows = new Map<string, Row>();
  /** The apps the person has skipped, kept while the list is off screen. */
  const skipped = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checkUntil = 0;
  /** Bumped when the list is hidden, so an answer for an earlier one is dropped. */
  let showing = 0;

  /** Skipped, and still not on the device: installed counts as installed. */
  const left = (row: Row): boolean => skipped.has(row.app.id) && !row.app.installed;
  const waiting = (): boolean =>
    [...rows.values()].some((r) => r.opened && !r.app.installed && !left(r));

  const fail = (error: UserError | null): void => {
    problem.replaceChildren(...(error ? [ErrorNote(error)] : []));
  };

  const paintCount = (): void => {
    const done = [...rows.values()].filter((r) => r.app.installed).length;
    const out = [...rows.values()].filter(left).length;
    const text =
      done === rows.size
        ? `All ${rows.size} installed. You can unplug your ${o.device()}.`
        : done + out === rows.size
          ? `${done} installed, ${out} skipped. You can unplug your ${o.device()}.`
          : out
            ? `${done} of ${rows.size} installed, ${out} skipped`
            : `${done} of ${rows.size} installed`;
    // Only when it changes, so a screen reader isn't told the same thing again.
    if (count.textContent !== text) count.textContent = text;
  };

  const paint = (row: Row): void => {
    const { installed } = row.app;
    const out = left(row);
    row.item.dataset.tone = installed ? "ok" : "pending";
    row.item.dataset.installed = String(installed);
    row.item.dataset.skipped = String(out);
    row.mark.replaceChildren(
      icon(installed ? "check" : "minus"),
      el("span", "step-word", installed ? "Installed" : out ? "Skipped" : "Not installed"),
    );
    row.reason.textContent =
      row.opened && !installed && !out ? `Open on your ${o.device()}: tap Install there.` : "";
    row.reason.hidden = row.reason.textContent === "";
    const lostFocus =
      (document.activeElement === row.button && installed) ||
      (document.activeElement === row.skip && (installed || out));
    row.button.hidden = installed;
    row.skip.hidden = installed || out;
    // Its button has gone: put the keyboard on the next app still to deal with.
    if (lostFocus) {
      const next = [...rows.values()].find((r) => !r.app.installed && !left(r));
      (next?.button ?? title).focus();
    }
  };

  const stopChecking = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };

  const checkSoon = (): void => {
    stopChecking();
    if (!waiting() || Date.now() > checkUntil) return;
    timer = setTimeout(() => void check(), CHECK_EVERY_MS);
  };

  async function check(): Promise<void> {
    const mine = showing;
    let found: StoreCheckResult;
    try {
      found = await o.check();
    } catch {
      found = { ok: false, error: CHECK_FAILED };
    }
    if (mine !== showing) return;
    if (found.ok) {
      const there = new Set(found.installed);
      for (const row of rows.values()) {
        if (row.app.installed === there.has(row.app.id)) continue;
        row.app = { ...row.app, installed: there.has(row.app.id) };
        paint(row);
      }
      fail(null);
      paintCount();
    } else {
      fail(found.error);
    }
    checkSoon();
  }

  async function open(row: Row): Promise<void> {
    const mine = showing;
    stopChecking();
    fail(null);
    let result: OpResult;
    try {
      result = await o.open(row.app.id);
    } catch {
      result = { ok: false, error: CHECK_FAILED };
    }
    if (mine !== showing) return;
    if (result.ok) {
      // Asking for it after all takes the skip back.
      skipped.delete(row.app.id);
      row.opened = true;
      checkUntil = Date.now() + CHECK_FOR_MS;
      paint(row);
      paintCount();
    } else {
      fail(result.error ?? CHECK_FAILED);
    }
    checkSoon();
  }

  const build = (app: PlayStoreApp): Row => {
    const item = el("li", "step-row store-row");
    item.dataset.storeApp = app.id;
    const mark = el("span", "step-mark");
    const text = el("div", "step-text");
    const reason = el("span", "step-reason");
    text.append(el("span", "step-label", app.name), reason);
    const button = el("button", "btn-ghost store-install", "Install");
    button.type = "button";
    button.append(el("span", "visually-hidden", ` ${app.name}`));
    const skip = el("button", "btn-ghost store-skip", "Skip");
    skip.type = "button";
    skip.append(el("span", "visually-hidden", ` ${app.name}`));
    const actions = el("div", "store-actions");
    actions.append(button, skip);
    const row: Row = { app, opened: false, item, mark, reason, button, skip };
    button.addEventListener("click", () => void open(row));
    skip.addEventListener("click", () => {
      skipped.add(app.id);
      paint(row);
      paintCount();
      checkSoon();
    });
    item.append(mark, text, actions);
    return row;
  };

  return {
    root,
    get shown() {
      return !root.hidden;
    },
    show(apps) {
      const same = apps.length === rows.size && apps.every((app) => rows.has(app.id));
      if (!same) {
        rows.clear();
        for (const app of apps) rows.set(app.id, build(app));
        list.replaceChildren(...[...rows.values()].map((r) => r.item));
        fail(null);
      }
      for (const app of apps) {
        const row = rows.get(app.id);
        if (!row) continue;
        row.app = app;
        paint(row);
      }
      note.textContent = `Sign in to the Play Store on your ${o.device()} first, and keep it unlocked. Install opens the app's page there: tap Install on that page, and the app is ticked here once it is on. Do them in any order. Press Skip on any you don't want.`;
      paintCount();
      root.hidden = false;
    },
    hide() {
      if (root.hidden) return;
      showing++;
      stopChecking();
      root.hidden = true;
      rows.clear();
      list.replaceChildren();
      fail(null);
    },
  };
}
