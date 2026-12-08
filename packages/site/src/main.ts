/**
 * The device check page: Before, Reading and Result, driven by body[data-state].
 * Device values only ever go into this page's own DOM, as text. The one thing
 * that leaves the page is the sighting, and only when the owner presses Add to
 * the registry.
 */
import { connect, type Device, webUsbAvailable } from "./adb";
import { apiBase } from "./api-base";
import {
  CheckError,
  checkFailureCopy,
  type Phase,
  SEND_FAILED,
  sendFailureCopy,
  unknownFailureCopy,
  unsendableCopy,
} from "./failures";
import {
  buildReadOut,
  CHECK_COMMANDS,
  knownName,
  type Outputs,
  REPORT_COMMANDS,
  type ReadOut,
  recognise,
  sightingFor,
} from "./readout";
import { redactReport } from "./redact";
import { onHandheld, SMALL_TOUCH_SCREEN } from "./where";

type State = "before" | "reading" | "result";

const REPORT_FILE = "bootible-device-report.txt";
/** Long enough for the browser to start the download before the file's URL goes. */
const REPORT_URL_LIFETIME_MS = 60_000;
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
  allowHelp: byId("allow-help"),
  stopWaiting: byId<HTMLButtonElement>("stop-waiting"),
  result: byId("result"),
  resultTitle: byId("result-title"),
  readout: byId<HTMLDListElement>("readout"),
  recognised: byId<HTMLParagraphElement>("recognised"),
  reportActions: byId("report-actions"),
  saveReport: byId<HTMLButtonElement>("save-report"),
  sendable: byId("sendable"),
  payload: byId<HTMLPreElement>("payload"),
  sendActions: byId("send-actions"),
  checkAgain: byId<HTMLParagraphElement>("check-again"),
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
/** Add to the registry: made when a check finishes, gone when the next one starts. */
let sendButton: HTMLButtonElement | undefined;
/** Ends the wait for Allow; there only while a check is connecting. */
let waiting: AbortController | undefined;

/** One primary button per screen: Add to the registry while it is there, else Check this device. */
function setPrimary(): void {
  const sending = sendButton !== undefined && document.body.dataset.state === "result";
  ui.check.className = sending ? "btn-ghost" : "btn-primary";
}

function setState(state: State): void {
  document.body.dataset.state = state;
  ui.before.hidden = state !== "before";
  ui.reading.hidden = state !== "reading";
  ui.result.hidden = state !== "result";
  ui.checkActions.hidden = state === "reading";
  setPrimary();
}

function addSendButton(): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn-primary";
  button.textContent = "Add to the registry";
  button.addEventListener("click", () => void send(button));
  ui.sendActions.replaceChildren(button);
  ui.sendActions.hidden = false;
  sendButton = button;
}

function removeSendButton(): void {
  ui.sendActions.replaceChildren();
  ui.sendActions.hidden = true;
  sendButton = undefined;
  setPrimary();
}

/** Shows or hides a status message; its words go into the span beside the icon. */
function say(el: HTMLElement, text: string | undefined): void {
  const span = el.querySelector("span");
  if (span) span.textContent = text ?? "";
  el.hidden = text === undefined;
}

function failureCopy(e: unknown, phase: Phase): string {
  return e instanceof CheckError ? checkFailureCopy(e.code) : unknownFailureCopy(phase);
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

function markStep(
  li: HTMLLIElement,
  kind: keyof typeof STEP_WORDS,
  word: string = STEP_WORDS[kind],
): void {
  li.className = `step is-${kind}`;
  li.firstElementChild?.replaceWith(icon(kind));
  const state = li.lastElementChild;
  if (state) state.textContent = word;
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
  row("Brand", r.brand);
  row("Product name", r.productName);
  row("Screens", r.screens.join(", "));
  row("Android version", androidVersion(r));
  row("Chip", chip(r));
  row("Platform", r.platform);
  row("Firmware", r.firmware);
  row("Vendor settings app", r.vendorApp ?? "None found");
  row("Serial", r.serial, "shown only to you");

  const supported = recognise(__REGISTRY__, read)?.name;
  const named = supported ?? knownName(read);
  if (named) {
    const name = document.createElement("strong");
    name.textContent = named;
    ui.recognised.replaceChildren(
      "bootible recognises this as ",
      name,
      supported ? "." : ". It cannot set this handheld up yet.",
    );
  } else {
    ui.recognised.textContent = "bootible does not know this device yet.";
  }

  ui.reportActions.hidden = false;
  const sighting = sightingFor(read);
  if (sighting.ok) {
    ui.payload.textContent = JSON.stringify(sighting.sighting, null, 2);
    ui.sendable.hidden = false;
    say(ui.unsendable, undefined);
    addSendButton();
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
  say(ui.sendError, undefined);
  say(ui.sendDone, undefined);
  ui.checkAgain.hidden = true;
  removeSendButton();
  ui.check.disabled = true;
  await release();
  ui.steps.replaceChildren();
  let allow: HTMLLIElement | undefined;
  let phase: Phase = "connect";
  waiting = new AbortController();
  try {
    const opened = await connect(() => {
      showReading();
      allow ??= addStep("Tap Allow on your device");
      markStep(allow, "active", STEP_WORDS.waiting);
      ui.allowHelp.hidden = false;
    }, waiting.signal);
    ui.allowHelp.hidden = true;
    device = opened;
    phase = "read";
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
    // The earlier read-out stays, but it can no longer be sent.
    ui.checkAgain.hidden = outputs === undefined;
    setState(outputs ? "result" : "before");
    say(ui.checkError, failureCopy(e, phase));
    ui.check.disabled = false;
    ui.check.focus();
  } finally {
    waiting = undefined;
    ui.allowHelp.hidden = true;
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
    setTimeout(() => URL.revokeObjectURL(url), REPORT_URL_LIFETIME_MS);
  } catch (e) {
    await release();
    say(ui.checkError, failureCopy(e, "read"));
  } finally {
    ui.saveReport.disabled = false;
  }
}

async function send(button: HTMLButtonElement): Promise<void> {
  if (!outputs) return;
  const sighting = sightingFor(outputs);
  if (!sighting.ok) return;
  say(ui.sendError, undefined);
  button.disabled = true;
  try {
    const response = await fetch(`${apiBase(location.hostname)}/api/registry/sightings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sighting.sighting),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (response.status === 204) {
      removeSendButton();
      say(ui.sendDone, "Added. Thank you.");
      return;
    }
    say(ui.sendError, sendFailureCopy(response.status));
  } catch {
    say(ui.sendError, SEND_FAILED);
  } finally {
    button.disabled = false;
  }
}

// ── Start ──

const here = {
  userAgent: navigator.userAgent,
  smallTouchScreen: matchMedia(SMALL_TOUCH_SCREEN).matches,
};
if (onHandheld(here)) {
  // The page reads a device from a computer: here there is nothing to press.
  ui.check.hidden = true;
  ui.onHandheld.hidden = false;
} else if (webUsbAvailable()) {
  ui.check.addEventListener("click", () => void check());
} else {
  ui.check.hidden = true;
  say(ui.unsupported, checkFailureCopy("unsupported"));
}
ui.stopWaiting.addEventListener("click", () => waiting?.abort());
ui.saveReport.addEventListener("click", () => void saveReport());
window.addEventListener("pagehide", () => void release());
setState("before");
