import { capabilitiesFor } from "@bootible/core/browser";
import { DeviceReach } from "../../components/DeviceReach";
import { GroupedPicker } from "../../components/GroupedPicker";
import { MediaBuilder, type MediaBuilderHandle } from "../../components/MediaBuilder";
import { StatusMessage } from "../../components/StatusMessage";
import {
  type AssembledScreen,
  assemble,
  type PickerKind,
  type ScreenContext,
  type SectionHandle,
} from "../../lib/capabilities";
import {
  currentAdapter,
  type DeviceAdapter,
  stepsFor,
  type WizardStep,
} from "../../lib/device-adapter";
import { el, fill } from "../../lib/dom";
import { showDone } from "../../lib/done";
import { icon, withIcon } from "../../lib/icons";
import { session } from "../../lib/session";
import "./sections";

// The shared wizard screens: configure, access, media and the picker. They are
// the same for every device. What they show comes from the selected device's
// adapter, as capability bindings (configure, access) or build methods (media).

/** Each step's name and heading, unless the device's adapter gives its own. */
const STEP_COPY: Record<WizardStep, { label: string; title: string }> = {
  configure: { label: "Configure", title: "Choose what gets set up" },
  access: { label: "Access", title: "Name it and choose how you reach it" },
  media: { label: "Build media", title: "Apply your setup" },
};

const stepCopy = (adapter: DeviceAdapter, step: WizardStep): { label: string; title: string } =>
  adapter.steps?.[step] ?? STEP_COPY[step];

const part = (step: string, name: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`#${step}-${name}`);

/** Replace the current history entry, so Back never lands on a screen that only
 *  bounced the user somewhere else. */
function redirect(view: string): void {
  location.replace(`#${view}`);
}

/** Fill a step's heading: its name, title and the line under it. */
function renderHead(step: WizardStep, adapter: DeviceAdapter): void {
  const copy = stepCopy(adapter, step);
  fill(`${step}-eyebrow`, copy.label);
  fill(`${step}-title`, copy.title);
  fill(`${step}-sub`, adapter.copy[step] ?? "");
}

/**
 * The summary rail: the device, its steps, and under each step that is done or
 * current, what was chosen there. A step still ahead shows its name only, and a
 * finished step keeps just its headline rows, so the rail stays short.
 */
function renderRail(rail: HTMLElement | null, at: WizardStep, adapter: DeviceAdapter): void {
  if (!rail) return;
  const steps = el("ol", "rail-steps");
  const all = stepsFor(adapter);
  const index = all.indexOf(at);
  all.forEach((name, i) => {
    const item = el("li", "rail-step");
    if (i === index) item.setAttribute("aria-current", "step");
    const head = el("div", "rail-step-head");
    const mark = el("span", "rail-step-mark");
    // Done steps get a tick, so the position never rests on colour alone.
    if (i < index) mark.append(icon("check", { label: "Done" }));
    else mark.textContent = String(i + 1);
    head.append(mark, el("span", "rail-step-name", stepCopy(adapter, name).label));
    item.append(head);
    if (i <= index) {
      const rows = adapter.summary(name).filter((row) => i === index || !row.detail);
      if (rows.length) {
        const list = el("dl", "rail-rows");
        for (const row of rows) {
          list.append(el("dt", "rail-key", row.key), el("dd", "rail-val", row.value));
        }
        item.append(list);
      }
    }
    steps.append(item);
  });
  rail.replaceChildren(
    el("h2", "rail-title", "Summary"),
    el("p", "rail-device", session.deviceName),
    steps,
    el("p", "rail-foot", "Nothing on your device changes until you confirm."),
  );
}

/** The footer: Back, and the one primary action that moves to the next step. */
function renderFoot(
  step: WizardStep,
  adapter: DeviceAdapter,
  onContinue?: () => void,
): { setBlocked(reason: string): void } {
  const foot = part(step, "foot");
  const all = stepsFor(adapter);
  const next = all[all.indexOf(step) + 1];
  const back = el("button", "btn-ghost", "Back");
  back.type = "button";
  back.dataset.back = "";
  const actions = el("div", "wizard-actions");
  const why = el("p", "wizard-blocked");
  why.hidden = true;
  let go: HTMLButtonElement | null = null;
  if (next && onContinue) {
    go = withIcon(
      el("button", "btn-primary", `Continue to ${stepCopy(adapter, next).label.toLowerCase()}`),
      "arrow-right",
      "after",
    );
    go.type = "button";
    go.dataset.action = "continue";
    why.id = `${step}-blocked`;
    go.addEventListener("click", onContinue);
    actions.append(go);
  }
  actions.append(back);
  foot?.replaceChildren(why, actions);
  return {
    setBlocked(reason) {
      why.textContent = reason;
      why.hidden = reason === "";
      if (!go) return;
      go.disabled = reason !== "";
      if (reason) go.setAttribute("aria-describedby", why.id);
      else go.removeAttribute("aria-describedby");
    },
  };
}

// One entry at a time per screen: a slower earlier load must not paint over a
// later one.
const entries: Record<string, number> = {};
// Whose sections each screen is showing, so another device's are never left up
// (or clickable) while the new device's options load.
const shownFor: Record<string, DeviceAdapter | undefined> = {};

/** Where to go from a step this device has nothing on: the next step it does
 *  have, else back to the start. */
function skipFrom(step: WizardStep, adapter: DeviceAdapter): WizardStep {
  const order: WizardStep[] = ["configure", "access", "media"];
  const has = stepsFor(adapter);
  return order.slice(order.indexOf(step) + 1).find((s) => has.includes(s)) ?? "configure";
}

/** Enter configure or access: load what it needs, then assemble its sections
 *  from the capabilities the selected device declared. */
async function enterAssembled(step: AssembledScreen): Promise<void> {
  const adapter = currentAdapter();
  const main = part(step, "main");
  if (!main) return;
  if (!adapter) {
    part(step, "rail")?.replaceChildren();
    part(step, "foot")?.replaceChildren();
    main.replaceChildren(
      StatusMessage({
        kind: "empty",
        message: "This device can't be set up from here yet. Go back and pick another.",
      }),
    );
    return;
  }
  if (step !== "configure" && adapter.configureIncomplete()) {
    redirect("configure");
    return;
  }
  const declare = step === "configure" ? adapter.configure : adapter.access;
  // A step the device declares nothing for is skipped, never shown empty.
  if (!declare || !stepsFor(adapter).includes(step)) {
    redirect(skipFrom(step, adapter));
    return;
  }
  const entry = (entries[step] ?? 0) + 1;
  entries[step] = entry;
  // Keep the keyboard where it was across a rebuild of the same screen.
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
    `#${step}-main [data-capability]`,
  )?.dataset.capability;

  renderHead(step, adapter);
  if (shownFor[step] !== adapter || !main.childElementCount) {
    main.replaceChildren(StatusMessage({ kind: "loading" }));
  }
  shownFor[step] = adapter;
  try {
    await (step === "configure" ? adapter.prepareConfigure() : adapter.prepareAccess?.());
  } catch {
    if (entry !== entries[step]) return;
    main.replaceChildren(
      StatusMessage({
        kind: "error",
        message: "Couldn't load this device's options.",
        onRetry: () => void enterAssembled(step),
      }),
    );
    return;
  }
  if (entry !== entries[step]) return;

  let handles: SectionHandle[] = [];
  const steps = stepsFor(adapter);
  const next = steps[steps.indexOf(step) + 1];
  const foot = renderFoot(step, adapter, () => {
    for (const handle of handles) {
      const bad = handle.invalid?.();
      if (bad) {
        bad.focus();
        bad.scrollIntoView?.({ block: "center" });
        return;
      }
    }
    if (next) location.hash = next;
  });
  const refresh = (): void => {
    renderRail(part(step, "rail"), step, adapter);
    for (const handle of handles) handle.refresh?.();
    foot.setBlocked(step === "configure" ? adapter.configureIncomplete() : "");
  };
  const ctx: ScreenContext = {
    changed: refresh,
    rerender: () => void enterAssembled(step),
    openPicker: (kind) => openPicker(kind),
  };
  handles = assemble(step, declare(), ctx);
  // Everything it declared has nothing to show right now: skip it the same way.
  if (handles.length === 0 && step !== "configure") {
    redirect(skipFrom(step, adapter));
    return;
  }
  main.replaceChildren(...handles.map((h) => h.root));
  refresh();
  if (focused) {
    main
      .querySelector<HTMLElement>(
        `[data-capability="${focused}"] :is(input:checked, input, select, button)`,
      )
      ?.focus();
  }
}

export const enterConfigure = (): Promise<void> => enterAssembled("configure");
export const enterAccess = (): Promise<void> => enterAssembled("access");

// ── picker ──────────────────────────────────────────────────────────────────

/** Open the shared picker screen on one list. The route names the task; which
 *  list it shows is state. */
export function openPicker(kind: PickerKind): void {
  session.pickerKind = kind;
  location.hash = "apps";
}

/** Enter the picker: show the list `session.pickerKind` names, or the first
 *  list the device has. A device with no lists goes back to configure. It is
 *  part of the configure step, so it carries the same summary rail, kept in
 *  step with every tick; Done goes back to configure. */
export async function enterApps(): Promise<void> {
  const adapter = currentAdapter();
  const pickers = adapter?.pickers() ?? {};
  const kinds = Object.keys(pickers) as PickerKind[];
  const kind = kinds.find((k) => k === session.pickerKind) ?? kinds[0];
  const binding = kind ? pickers[kind] : undefined;
  const body = document.querySelector<HTMLElement>("#apps-body");
  if (!adapter || !binding || !kind || !body) {
    redirect("configure");
    return;
  }
  session.pickerKind = kind;
  fill("apps-eyebrow", stepCopy(adapter, "configure").label);
  fill("apps-title", binding.title);
  fill("apps-sub", binding.sub);
  const count = document.querySelector<HTMLElement>("#apps-count");
  const showCount = (): void => {
    const n = binding.count();
    if (count) count.textContent = `${n} ${binding.noun}${n === 1 ? "" : "s"} selected`;
    renderRail(part("apps", "rail"), "configure", adapter);
  };
  if (count) count.textContent = "";
  renderRail(part("apps", "rail"), "configure", adapter);
  body.replaceChildren(
    GroupedPicker({
      status: { kind: "loading", message: binding.loading },
      onToggleItem: () => {},
    }),
  );
  try {
    const nodes = await binding.load(showCount);
    if (session.pickerKind !== kind) return; // another list was opened meanwhile
    body.replaceChildren(...nodes);
    showCount();
  } catch {
    if (session.pickerKind !== kind) return;
    body.replaceChildren(
      GroupedPicker({
        status: { kind: "error", message: binding.failed, onRetry: () => void enterApps() },
        onToggleItem: () => {},
      }),
    );
  }
}

// ── media ───────────────────────────────────────────────────────────────────

let builder: MediaBuilderHandle | null = null;

// Progress for every write arrives on one channel; the builder routes it.
window.bootible?.onUsbProgress?.((event) => builder?.onProgress(event));

/** The shared "find my device / reach it by address" block for a completion
 *  panel, filled in with what the app already knows about the device. */
function deviceReach(adapter: DeviceAdapter): (() => HTMLElement) | undefined {
  const mode = capabilitiesFor(session.deviceId)?.verify;
  if (!mode) return undefined;
  return () =>
    DeviceReach({
      ...adapter.reach(),
      onFindDevice: () => {
        location.hash = "watch";
      },
      onVerify: (ip, user) =>
        window.bootible?.verifyDevice?.(ip, user, mode) ??
        Promise.resolve({ reachable: false, output: "unavailable" }),
    });
}

/** What an earlier step still needs, each with the way back to fix it. Said
 *  here, on arrival, instead of only when the user tries to apply. */
function blockerNotice(adapter: DeviceAdapter): HTMLElement {
  const notice = el("div", "media-blockers");
  for (const blocker of adapter.mediaBlockers?.() ?? []) {
    notice.append(
      StatusMessage(
        {
          kind: "warning",
          message: blocker.message,
          actionLabel: `Go to ${stepCopy(adapter, blocker.step).label}`,
          onAction: () => {
            location.hash = blocker.step;
          },
        },
        { live: true },
      ),
    );
  }
  return notice;
}

/** Enter media: the shared MediaBuilder over the selected device's methods. */
export async function enterMedia(): Promise<void> {
  const adapter = currentAdapter();
  const main = part("media", "main");
  if (!main) return;
  if (!adapter?.media || adapter.configureIncomplete()) {
    redirect("configure");
    return;
  }
  renderHead("media", adapter);
  renderRail(part("media", "rail"), "media", adapter);
  renderFoot("media", adapter);
  const notice = blockerNotice(adapter);
  // Work in flight keeps its builder (and its progress): leaving the screen
  // doesn't stop it. Otherwise build afresh, from the choices as they are now.
  if (builder?.running && main.contains(builder.root)) {
    main.querySelector(":scope > .media-blockers")?.replaceWith(notice);
  } else {
    const methods = adapter.media({ report: (status) => builder?.report(status) });
    builder = MediaBuilder({
      methods,
      completionExtra: deviceReach(adapter),
      onDone: (receipt) => {
        showDone(receipt);
        location.hash = "done";
      },
    });
    main.replaceChildren(notice, builder.root);
  }
  await builder.enter();
}
