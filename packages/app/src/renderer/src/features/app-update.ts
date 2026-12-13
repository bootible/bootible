// The bar for the app's own update (main/app-update.ts downloads it in the
// background). It sits with the earlier-write bar under the header, on every
// screen, and appears only once an update is ready: "Restart to update". While
// a job runs (a USB write, a device apply) it says the update waits, and offers
// no restart. Nothing is shown while there is no update, or when looking for one
// failed.
import type { AppUpdateRestartResult, AppUpdateState } from "@bootible/core";
import { StatusMessage } from "../components/StatusMessage";
import { el } from "../lib/dom";

export interface AppUpdateApi {
  appUpdate(): Promise<AppUpdateState>;
  onAppUpdate(cb: (state: AppUpdateState) => void): () => void;
  restartToUpdate(): Promise<AppUpdateRestartResult>;
}

export interface AppUpdateView {
  text: string;
  /** Offer "Restart to update". */
  restart: boolean;
}

/** What the bar says, or null when there is nothing to show. */
export function appUpdateView(state: AppUpdateState): AppUpdateView | null {
  if (state.status !== "ready") return null;
  if (state.busy) {
    return {
      text: `bootible ${state.version} is ready. Restart to update once the current job has finished, or it installs when you close bootible.`,
      restart: false,
    };
  }
  return { text: `bootible ${state.version} is ready. Restart to update.`, restart: true };
}

/** Show the bar in `host` whenever an update is ready. */
export function watchAppUpdate(host: HTMLElement, api: AppUpdateApi): void {
  let shown = "";

  const render = (state: AppUpdateState): void => {
    const view = appUpdateView(state);
    const key = view ? `${view.text}|${view.restart}` : "";
    if (key === shown) return;
    shown = key;
    if (!view) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    // Rebuilding the bar moves focus off its button: keep it where it was.
    const hadFocus = host.contains(document.activeElement);
    // The bar is the live region; a nested one would be read twice.
    host.replaceChildren(StatusMessage({ kind: "info", message: view.text }, { live: false }));
    if (view.restart) {
      const button = el("button", "btn-ghost app-update-action", "Restart to update");
      button.type = "button";
      button.addEventListener("click", () => {
        button.disabled = true;
        void api
          .restartToUpdate()
          .catch((): AppUpdateRestartResult => ({ ok: false, reason: "" }))
          .then((result) => {
            // Refused (a job started meanwhile): the main process sends the new
            // state, which redraws the bar. Until then the button works again.
            if (!result.ok) button.disabled = false;
          });
      });
      host.append(button);
      if (hadFocus) button.focus();
    }
    host.hidden = false;
  };

  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  // A change heard first is newer than the answer to the first question.
  let heard = false;
  api.onAppUpdate((state) => {
    heard = true;
    render(state);
  });
  void api
    .appUpdate()
    .then((state) => {
      if (!heard) render(state);
    })
    // Can't tell: show nothing rather than something wrong.
    .catch(() => {});
}
