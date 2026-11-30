import type {
  AdbDevice,
  AdbStatus,
  AndroidApplyResult,
  AndroidPlanResult,
  AndroidPlanStep,
  AndroidStepEvent,
} from "@bootible/core";
import { Section } from "../../components/Section";
import { el } from "../../lib/dom";
import { androidState } from "./index";

// ── Connect a device and apply the setup over ADB ───────────────────────────
// Find adb (or fetch Google's), list connected devices, preview the plan, then
// apply it. Only a device bootible recognises (the registry's adb_detect) can be
// changed; anything else, or no device at all, gets the preview.

const PLATFORM_TOOLS_PAGE = "https://developer.android.com/tools/releases/platform-tools";

interface ConnectState {
  adb?: AdbStatus;
  devices: AdbDevice[];
  serial: string | null;
  plan?: AndroidPlanResult;
  events: AndroidStepEvent[];
  result?: AndroidApplyResult;
  busy?: string;
  error?: string;
}

const state: ConnectState = { devices: [], serial: null, events: [] };

function button(
  label: string,
  primary: boolean,
  onClick: () => void,
  disabled = false,
): HTMLButtonElement {
  const b = el("button", primary ? "btn-primary" : "btn-ghost", label) as HTMLButtonElement;
  b.type = "button";
  b.disabled = disabled || !!state.busy;
  b.addEventListener("click", onClick);
  return b;
}

function actionsRow(...buttons: HTMLElement[]): HTMLElement {
  const row = el("div", "cz-span android-connect-actions");
  row.append(...buttons);
  return row;
}

async function busy(label: string, work: () => Promise<void>): Promise<void> {
  state.busy = label;
  state.error = undefined;
  render();
  try {
    await work();
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.busy = undefined;
    render();
  }
}

const api = () => window.bootible?.android;

async function refreshDevices(): Promise<void> {
  const a = api();
  if (!a) return;
  state.adb = await a.adbStatus();
  state.devices = state.adb.found ? await a.devices() : [];
  const ready = state.devices.filter((d) => d.state === "device");
  if (!ready.some((d) => d.serial === state.serial)) state.serial = ready[0]?.serial ?? null;
  state.plan = undefined;
  state.result = undefined;
  state.events = [];
}

async function preview(): Promise<void> {
  const a = api();
  if (!a) return;
  state.result = undefined;
  state.events = [];
  state.plan = await a.plan(state.serial, structuredClone(androidState));
}

async function apply(dryRun: boolean): Promise<void> {
  const a = api();
  if (!a || !state.serial) return;
  state.events = [];
  const off = a.onStep((e) => {
    const i = state.events.findIndex((x) => x.id === e.id);
    if (i >= 0) state.events[i] = e;
    else state.events.push(e);
    render();
  });
  try {
    state.result = await a.apply({
      serial: state.serial,
      config: structuredClone(androidState),
      dryRun,
    });
  } finally {
    off();
  }
}

async function undo(): Promise<void> {
  const a = api();
  if (!a || !state.serial) return;
  state.events = [];
  const off = a.onStep((e) => {
    state.events.push(e);
    render();
  });
  try {
    state.result = await a.undo(state.serial);
  } finally {
    off();
  }
}

function adbRow(): HTMLElement {
  const row = el("div", "cz-span android-connect-row");
  if (!state.adb) {
    row.append(el("p", "muted", "Checking for ADB on this PC…"));
    return row;
  }
  if (!state.adb.found) {
    const text = el(
      "p",
      "cz-desc",
      "bootible talks to the handheld with ADB, Android's debugging tool, which isn't on this PC. Get ADB downloads Google's platform-tools into bootible's own folder; Google's terms for it are on its ",
    );
    const link = el("a", "", "release page") as HTMLAnchorElement;
    link.href = "#";
    link.addEventListener("click", (ev) => {
      ev.preventDefault();
      void window.bootible?.openPath?.(PLATFORM_TOOLS_PAGE);
    });
    text.append(link, ".");
    row.append(
      text,
      button("Get ADB", true, () =>
        busy("Downloading ADB…", async () => {
          state.adb = await api()?.installAdb();
          await refreshDevices();
        }),
      ),
    );
    return row;
  }
  const ready = state.devices.filter((d) => d.state === "device");
  const waiting = state.devices.filter((d) => d.state === "unauthorized");
  let text: string;
  if (ready.length) {
    text = "";
  } else if (waiting.length) {
    text =
      "A device is connected but hasn't allowed this PC yet: tap Allow on the USB debugging prompt on its screen, then Find devices.";
  } else {
    text =
      "No device found. On the handheld, turn on Developer options (tap Build number seven times), then USB debugging, and plug it in.";
  }
  if (ready.length > 1) {
    const sel = el("select", "uw-select") as HTMLSelectElement;
    for (const d of ready) {
      const opt = document.createElement("option");
      opt.value = d.serial;
      opt.textContent = `${d.model ?? d.serial}${d.wireless ? " (Wi-Fi)" : ""}`;
      sel.append(opt);
    }
    sel.value = state.serial ?? "";
    sel.addEventListener("change", () => {
      state.serial = sel.value;
      state.plan = undefined;
      render();
    });
    row.append(sel);
  } else if (ready[0]) {
    row.append(
      el(
        "p",
        "cz-name",
        `Connected: ${ready[0].model ?? ready[0].serial}${ready[0].wireless ? " over Wi-Fi" : ""}`,
      ),
    );
  }
  if (text) row.append(el("p", "cz-desc", text));
  row.append(button("Find devices", false, () => busy("Looking for devices…", refreshDevices)));
  return row;
}

function deviceLine(plan: AndroidPlanResult): HTMLElement | null {
  const f = plan.facts;
  if (!f) {
    return el(
      "p",
      "cz-desc cz-span",
      "No device connected: this is everything bootible would do, without checking what's already there.",
    );
  }
  // Many models already start with the maker's name ("AYN Thor").
  const about = f.model.toLowerCase().startsWith(f.manufacturer.toLowerCase())
    ? f.model
    : `${f.manufacturer} ${f.model}`.trim();
  const android = f.androidVersion ? `, Android ${f.androidVersion}` : "";
  return plan.device
    ? el("p", "cz-name cz-span", `${plan.device.name} recognised (${about}${android}).`)
    : el(
        "p",
        "cz-desc cz-span",
        `bootible doesn't recognise this ${about}${android}, so it shows what it would do but won't change anything on it.`,
      );
}

const MARKS: Record<string, [string, string]> = {
  todo: ["vr-skip", "·"],
  done: ["vr-pass", "✓"],
  skip: ["vr-skip", "–"],
  ok: ["vr-pass", "✓"],
  failed: ["vr-fail", "✗"],
  skipped: ["vr-skip", "–"],
  running: ["vr-skip", "…"],
  "would-run": ["vr-skip", "→"],
};

function line(status: string, label: string, detail?: string): HTMLElement {
  const [cls, mark] = MARKS[status] ?? ["vr-skip", "·"];
  const li = el("li", `vr-check ${cls}`);
  li.append(
    el("span", "vr-mark", mark),
    el("span", "", label),
    el("span", "vr-detail", detail ?? ""),
  );
  return li;
}

function stepDetail(s: AndroidPlanStep): string | undefined {
  if (s.kind === "install" && s.status === "todo")
    return s.url ?? `No download found: ${s.sourceError}`;
  return s.reason;
}

function planList(plan: AndroidPlanResult): HTMLElement {
  const list = el("ul", "vr-list cz-span");
  if (!plan.steps.length)
    list.append(el("li", "muted", "Nothing to do: pick some apps or settings above."));
  for (const s of plan.steps) list.append(line(s.status, s.label, stepDetail(s)));
  return list;
}

function resultBlock(result: AndroidApplyResult): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (result.blocked) {
    out.push(el("p", "vr-verdict fail cz-span", result.blocked));
    return out;
  }
  const list = el("ul", "vr-list cz-span");
  for (const e of state.events) list.append(line(e.status, e.label, e.detail));
  out.push(list);
  const verdict = result.dryRun
    ? "Dry run: nothing on the device was changed."
    : `${result.ok} done, ${result.failed} failed, ${result.skipped} skipped.`;
  out.push(el("p", `vr-verdict ${result.failed ? "fail" : "ok"} cz-span`, verdict));
  if (result.changed.length) {
    out.push(
      el("p", "cz-desc cz-span", `Still changed on the device: ${result.changed.join(", ")}.`),
      actionsRow(button("Put those back", false, () => busy("Putting settings back…", undo))),
    );
  }
  return out;
}

function render(): void {
  document.querySelector("#android-device")?.replaceWith(deviceSection());
}

/** The "Your device" section of the Android screen. */
export function deviceSection(): HTMLElement {
  const rows: HTMLElement[] = [adbRow()];
  const plan = state.plan;
  if (state.adb?.found) {
    const actions = actionsRow();
    actions.append(
      button(state.serial ? "Check the device" : "Preview without a device", false, () =>
        busy("Reading the device…", preview),
      ),
    );
    if (state.serial) {
      actions.append(
        button("Dry run", false, () => busy("Dry run…", () => apply(true))),
        button("Set it up", true, () => busy("Setting up…", () => apply(false)), !plan?.device),
      );
    }
    rows.push(actions);
  }
  if (state.busy) rows.push(el("p", "muted cz-span", state.busy));
  if (state.error) rows.push(el("p", "vr-verdict fail cz-span", state.error));
  if (state.result) {
    rows.push(...resultBlock(state.result));
  } else if (plan) {
    const who = deviceLine(plan);
    if (who) rows.push(who);
    rows.push(planList(plan));
  }
  const section = Section("Your device", rows);
  section.id = "android-device";
  return section;
}

/** Check for adb and devices the first time the screen opens. */
export function startDeviceCheck(): void {
  if (state.adb) return;
  void busy("Looking for devices…", refreshDevices);
}
