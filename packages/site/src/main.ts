/**
 * The device check page: Before, Reading and Result, driven by body[data-state].
 * Device values only ever go into this page's own DOM, as text. The one thing
 * that leaves the page is the sighting, and only when the owner presses Add to
 * the registry.
 */
import { connect, type Device, webUsbAvailable } from "./adb";
import { apiBase } from "./api-base";
import {
  CHECK_FAILED,
  CheckError,
  checkFailureCopy,
  SEND_FAILED,
  sendFailureCopy,
  unsendableCopy,
} from "./failures";
import {
  buildReadOut,
  CHECK_COMMANDS,
  type Outputs,
  REPORT_COMMANDS,
  type ReadOut,
  recognise,
  sightingFor,
} from "./readout";
import { redactReport } from "./redact";

type State = "before" | "reading" | "result";

const REPORT_FILE = "bootible-device-report.txt";
const SVG = "http://www.w3.org/2000/svg";

const STEP_LABELS: Record<keyof typeof CHECK_COMMANDS, string> = {
  getprop: "Read the device's properties",
  packages: "List the installed apps",
  size: "Read the screen size",
};

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`The page is missing #${id}`);
  return el as T;
}

const ui = {
  before: byId("before"),
  reading: byId("reading"),
  readingTitle: byId("reading-title"),
  steps: byId<HTMLOListElement>("steps"),
  result: byId("result"),
  resultTitle: byId("result-title"),
  readout: byId<HTMLDListElement>("readout"),
  recognised: byId<HTMLParagraphElement>("recognised"),
  reportActions: byId("report-actions"),
  saveReport: byId<HTMLButtonElement>("save-report"),
  sendable: byId("sendable"),
  payload: byId<HTMLPreElement>("payload"),
  send: byId<HTMLButtonElement>("send"),
  sendDone: byId("send-done"),
  unsendable: byId("unsendable"),
  sendError: byId("send-error"),
  checkActions: byId("check-actions"),
  check: byId<HTMLButtonElement>("check"),
  unsupported: byId("unsupported"),
  onHandheld: byId("on-handheld"),
  checkError: byId("check-error"),
};

/** The open device, kept after a check so the report can be read from it. */
let device: Device | undefined;
/** The last finished check, left on screen when a later one fails. */
let outputs: Outputs | undefined;

function setState(state: State): void {
  document.body.dataset.state = state;
  ui.before.hidden = state !== "before";
  ui.reading.hidden = state !== "reading";
  ui.result.hidden = state !== "result";
  ui.checkActions.hidden = state === "reading";
  // One primary button per screen: on the result, Add to the registry is it.
  ui.check.className = state === "result" ? "btn-ghost" : "btn-primary";
}

/** Shows or hides a status message; its words go into the span beside the icon. */
function say(el: HTMLElement, text: string | undefined): void {
  const span = el.querySelector("span");
  if (span) span.textContent = text ?? "";
  el.hidden = text === undefined;
}

function failureCopy(e: unknown): string {
  return e instanceof CheckError ? checkFailureCopy(e.code) : CHECK_FAILED;
}

async function release(): Promise<void> {
  const open = device;
  device = undefined;
  ui.reportActions.hidden = true;
  await open?.close();
}

// ── Reading ──

function icon(kind: "waiting" | "active" | "done"): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  if (kind === "done") {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", "m3 8.5 3 3 7-7");
    svg.append(path);
  } else {
    const circle = document.createElementNS(SVG, "circle");
    circle.setAttribute("cx", "8");
    circle.setAttribute("cy", "8");
    circle.setAttribute("r", kind === "active" ? "3" : "5.5");
    svg.append(circle);
  }
  return svg;
}

const STEP_WORDS = { waiting: "Waiting", active: "Reading", done: "Done" } as const;

function addStep(label: string): HTMLLIElement {
  const li = document.createElement("li");
  const text = document.createElement("span");
  text.textContent = label;
  const state = document.createElement("span");
  state.className = "step-state";
  li.append(icon("waiting"), text, state);
  markStep(li, "waiting");
  ui.steps.append(li);
  return li;
}

function markStep(li: HTMLLIElement, kind: keyof typeof STEP_WORDS): void {
  li.className = `step is-${kind}`;
  li.firstElementChild?.replaceWith(icon(kind));
  const state = li.lastElementChild;
  if (state) state.textContent = STEP_WORDS[kind];
}

function showReading(): void {
  if (document.body.dataset.state === "reading") return;
  setState("reading");
  ui.readingTitle.focus();
}

// ── Result ──

function row(term: string, value: string, aside?: string): void {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  if (value) {
    dd.textContent = value;
  } else {
    dd.textContent = "Not reported";
    dd.className = "not-reported";
  }
  if (aside) {
    const note = document.createElement("span");
    note.className = "aside";
    note.textContent = aside;
    dd.append(note);
  }
  ui.readout.append(dt, dd);
}

function chip(r: ReadOut): string {
  if (!r.abis.length) return r.soc;
  return r.soc ? `${r.soc} (${r.abis.join(", ")})` : r.abis.join(", ");
}

function androidVersion(r: ReadOut): string {
  if (!r.androidVersion) return "";
  return r.sdk ? `${r.androidVersion} (API ${r.sdk})` : r.androidVersion;
}

function showResult(read: Outputs): void {
  const r = buildReadOut(read);
  ui.readout.replaceChildren();
  row("Make", r.make);
  row("Model", r.model);
  row("Device ID", r.device);
  row("Screens", r.screens.join(", "));
  row("Android version", androidVersion(r));
  row("Chip", chip(r));
  row("Firmware", r.firmware);
  row("Serial", r.serial, "shown only to you");

  const known = recognise(__REGISTRY__, read);
  if (known) {
    const name = document.createElement("strong");
    name.textContent = known.name;
    ui.recognised.replaceChildren("bootible recognises this as ", name, ".");
  } else {
    ui.recognised.textContent = "bootible does not know this device yet.";
  }

  ui.reportActions.hidden = false;
  say(ui.sendError, undefined);
  say(ui.sendDone, undefined);
  ui.send.hidden = false;
  ui.send.disabled = false;
  const sighting = sightingFor(read);
  if (sighting.ok) {
    ui.payload.textContent = JSON.stringify(sighting.sighting, null, 2);
    ui.sendable.hidden = false;
    say(ui.unsendable, undefined);
  } else {
    ui.payload.textContent = "";
    ui.sendable.hidden = true;
    say(ui.unsendable, unsendableCopy(sighting.error));
  }

  setState("result");
  ui.resultTitle.focus();
}

// ── Actions ──

async function check(): Promise<void> {
  say(ui.checkError, undefined);
  ui.check.disabled = true;
  await release();
  ui.steps.replaceChildren();
  let allow: HTMLLIElement | undefined;
  try {
    const opened = await connect(() => {
      showReading();
      allow ??= addStep("Tap Allow on your device");
      markStep(allow, "active");
    });
    device = opened;
    if (allow) markStep(allow, "done");
    showReading();

    const steps = Object.entries(STEP_LABELS).map(
      ([key, label]) => [key as keyof typeof CHECK_COMMANDS, addStep(label)] as const,
    );
    const read: Outputs = {};
    for (const [key, li] of steps) {
      markStep(li, "active");
      read[key] = await opened.run(CHECK_COMMANDS[key]);
      markStep(li, "done");
    }
    outputs = read;
    showResult(read);
  } catch (e) {
    await release();
    setState(outputs ? "result" : "before");
    say(ui.checkError, failureCopy(e));
  } finally {
    ui.check.disabled = false;
  }
}

async function saveReport(): Promise<void> {
  const open = device;
  if (!open || !outputs) return;
  say(ui.checkError, undefined);
  ui.saveReport.disabled = true;
  try {
    const full: Outputs = { ...outputs };
    for (const [key, command] of Object.entries(REPORT_COMMANDS)) {
      full[key as keyof typeof REPORT_COMMANDS] = await open.run(command);
    }
    const blob = new Blob([redactReport(full)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = REPORT_FILE;
    link.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    await release();
    say(ui.checkError, failureCopy(e));
  } finally {
    ui.saveReport.disabled = false;
  }
}

async function send(): Promise<void> {
  if (!outputs) return;
  const sighting = sightingFor(outputs);
  if (!sighting.ok) return;
  say(ui.sendError, undefined);
  ui.send.disabled = true;
  try {
    const response = await fetch(`${apiBase(location.hostname)}/api/registry/sightings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sighting.sighting),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (response.status === 204) {
      ui.send.hidden = true;
      say(ui.sendDone, "Added. Thank you.");
      return;
    }
    say(ui.sendError, sendFailureCopy(response.status));
  } catch {
    say(ui.sendError, SEND_FAILED);
  } finally {
    ui.send.disabled = false;
  }
}

// ── Start ──

if (webUsbAvailable()) {
  ui.check.addEventListener("click", () => void check());
} else {
  ui.check.hidden = true;
  say(ui.unsupported, checkFailureCopy("unsupported"));
}
if (matchMedia("(pointer: coarse) and (max-width: 760px)").matches) {
  ui.onHandheld.hidden = false;
}
ui.saveReport.addEventListener("click", () => void saveReport());
ui.send.addEventListener("click", () => void send());
window.addEventListener("pagehide", () => void release());
setState("before");
