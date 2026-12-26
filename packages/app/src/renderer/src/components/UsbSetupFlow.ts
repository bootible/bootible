import type {
  AdbDevice,
  AdbDeviceScan,
  AdbStatus,
  AndroidApplyRequest,
  AndroidApplyResult,
  AndroidConfig,
  AndroidPlanResult,
  AndroidPlanStep,
  OpResult,
  SetupStepEvent,
  StoreCheckResult,
  UserError,
} from "@bootible/core";
import {
  OBTAINIUM_PACKAGE,
  obtainiumAccess,
  PLAY_STORE_PACKAGE,
  playStoreApps,
  storeAppPackage,
} from "@bootible/core/browser";
import { el } from "../lib/dom";
import { onLinux, onMac, thisComputer } from "../lib/host";
import { withIcon } from "../lib/icons";
import { markObtainiumTokenDone, obtainiumTokenDone } from "../lib/session";
import { ChoiceCards } from "./ChoiceCards";
import { CompletionPanel } from "./CompletionPanel";
import { ErrorNote } from "./ErrorNote";
import { uid } from "./Field";
import { PlayStoreList } from "./PlayStoreList";
import { ProgressPanel } from "./ProgressPanel";
import { StatusMessage } from "./StatusMessage";
import { StepList, type StepRow, stepEventRow } from "./StepList";

/** The calls the flow makes to main (window.bootible.android). */
export interface UsbSetupApi {
  devices(): Promise<AdbDeviceScan>;
  installAdb(): Promise<AdbStatus>;
  plan(serial: string | null, config: AndroidConfig): Promise<AndroidPlanResult>;
  apply(req: AndroidApplyRequest): Promise<AndroidApplyResult>;
  undo(serial: string): Promise<AndroidApplyResult>;
  cancel(): Promise<OpResult>;
  openAccount(serial: string): Promise<OpResult>;
  openStore(serial: string, appId: string): Promise<OpResult>;
  typeText(serial: string, text: string): Promise<OpResult>;
  checkStore(serial: string, own?: readonly string[]): Promise<StoreCheckResult>;
  onStep(cb: (event: SetupStepEvent) => void): () => void;
}

export interface UsbSetupOptions {
  /** The bridge to main, or undefined outside the app. */
  api(): UsbSetupApi | undefined;
  /** The choices to apply, as they are right now. */
  config(): AndroidConfig;
  /** The device picked in bootible: the only one a real setup may change. */
  device(): { id: string; name: string };
  /** A setup started or ended, so a host can lock what must not change. */
  onRunningChange?(running: boolean): void;
  /** Open a run's log file, when the person asks. */
  openLog?(path: string): void;
}

export interface UsbSetupHandle {
  root: HTMLElement;
  /** The screen was entered: look for the device again, and re-check the plan
   *  if the choices changed. A run in flight is left alone. */
  enter(): Promise<void>;
  readonly running: boolean;
}

/** Google's page for the tool bootible downloads, with its terms. */
const PLATFORM_TOOLS_PAGE = "https://developer.android.com/tools/releases/platform-tools";
/** The size of Google's platform-tools download for Windows. */
const adbDownloadSize = (): string =>
  onMac() ? "about 17 MB" : onLinux() ? "about 10 MB" : "about 8 MB";

const NO_BRIDGE: UserError = { message: "Setting up over USB only works inside the bootible app." };
const SCAN_FAILED: UserError = {
  message: "Couldn't check for your device. Unplug it, plug it back in, then press Retry.",
};
const PLAN_FAILED: UserError = {
  message: "Couldn't read the device. Check it is unlocked and still plugged in, then press Retry.",
};
const RUN_FAILED = "The setup stopped unexpectedly. Check the cable, then press Try again.";

type Link =
  | { kind: "checking" }
  | { kind: "no-adb"; error?: UserError }
  | { kind: "installing" }
  | { kind: "failed"; error: UserError }
  | { kind: "devices"; devices: AdbDevice[] };

/** What kind of run is in flight. */
type Run = "setup" | "dry-run" | "undo";

const nameOf = (device: AdbDevice): string => device.model ?? device.serial;

/** What is wrong with a connected device that can't be used, and what to do. */
function unusable(device: AdbDevice): string {
  const name = device.model ? `${device.model}: ` : "";
  if (device.state === "unauthorized") {
    return `${name}Unlock the handheld and tap Allow on the USB debugging prompt.`;
  }
  if (device.state === "offline") {
    return `${name}Connected but not responding. Unplug it, plug it back in, then press Refresh.`;
  }
  if (device.state === "no permissions") {
    const fix = onLinux()
      ? "Install your system's Android USB rules (android-udev on Arch, android-sdk-platform-tools-common on Ubuntu and Debian), then plug it in again and press Refresh."
      : "Unplug it, plug it back in, then press Refresh.";
    return `${name}bootible isn't allowed to talk to it from ${thisComputer()}. ${fix}`;
  }
  return `${name}It is in ${device.state} mode. Restart it normally, then press Refresh.`;
}

/** A plan step as a row: a plain reason, with the address, file or commands
 *  behind "Show details". */
function planRow(step: AndroidPlanStep): StepRow {
  const base = { id: step.id, label: step.label };
  if (step.status === "done") return { ...base, status: "already-done", reason: step.reason };
  if (step.status === "skip") return { ...base, status: "skipped", reason: step.reason };
  if (step.kind === "install") {
    if (step.file) {
      return { ...base, status: "todo", reason: "Installs the file you chose.", detail: step.file };
    }
    if (step.url) {
      return {
        ...base,
        status: "todo",
        reason: "Downloads the app, then installs it.",
        detail: step.url,
      };
    }
    return {
      ...base,
      status: "todo",
      reason: "No download was found for this app, so this step would fail.",
      detail: step.sourceError,
    };
  }
  const copies = (step.push ?? []).map((p) => `${p.file} → ${p.to}`);
  return {
    ...base,
    status: "todo",
    reason: step.reason,
    detail: [...copies, ...(step.commands ?? [])].join("\n") || undefined,
  };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * Set a device up over a USB cable with ADB, in the same four steps on every
 * device that is set up this way:
 *
 * 1. connect the device (each way that can go wrong has its own message),
 * 2. review the plan, which is checked as soon as the right device is connected,
 * 3. run it, with live steps, progress and Cancel,
 * 4. the shared completion panel: what was done, skipped and failed, the way to
 *    put changed settings back, and what to do next. Apps only the Play Store has
 *    follow in a list of their own, which the person works through.
 *
 * Only the device picked in bootible can be changed. Anything else that is
 * connected (a phone, a TV, another handheld) is named for what it is and can
 * only be previewed. The step list is patched in place as events arrive, so a
 * long run never rebuilds the block or drops keyboard focus.
 */
export function UsbSetupFlow(o: UsbSetupOptions): UsbSetupHandle {
  const root = el("div", "usb-setup");

  let link: Link = { kind: "checking" };
  let serial: string | null = null;
  let plan: AndroidPlanResult | null = null;
  /** The serial and choices the plan on screen was made for. */
  let planKey = "";
  let planning = false;
  let planError: UserError | null = null;
  let run: Run | null = null;
  /** A setup has ended for the plan on screen: the Play Store list follows it. */
  let setUp = false;
  /** Bumped on every scan and plan, so a slower earlier answer is dropped. */
  let scans = 0;
  let plans = 0;
  /** Devices the person chose to set up without a Google account, by their own
   *  serial number. */
  const accountSkipped = new Set<string>();
  /** The sign-in screen was opened on the device and the device not read since. */
  let accountOpened = false;
  let accountError: UserError | null = null;

  // ── 1. connect ──
  const connectStep = el("section", "media-step usb-connect");
  const connectHost = el("div", "usb-connect-state");
  const refreshBtn = withIcon(el("button", "btn-ghost usb-refresh", "Refresh"), "refresh");
  refreshBtn.type = "button";
  refreshBtn.dataset.action = "refresh";
  connectStep.append(
    el("h2", "media-step-label", "1. Connect your device"),
    connectHost,
    refreshBtn,
  );

  // ── 2. review the plan ──
  const planStep = el("section", "media-step usb-plan");
  const planNote = el("div", "usb-plan-note");
  const steps = StepList("Setup steps");
  planStep.append(el("h2", "media-step-label", "2. Review the plan"), planNote, steps.root);

  // ── 3. run ──
  const goStep = el("section", "media-step media-go");
  const why = el("p", "media-blocked");
  why.id = uid("usb-setup-blocked");
  const actions = el("div", "media-actions");
  const setupBtn = el("button", "btn-primary", "Set it up");
  setupBtn.type = "button";
  setupBtn.dataset.action = "setup";
  const dryBtn = el("button", "btn-ghost", "Dry run");
  dryBtn.type = "button";
  dryBtn.dataset.action = "dry-run";
  const previewBtn = el("button", "btn-ghost", "Preview without a device");
  previewBtn.type = "button";
  previewBtn.dataset.action = "preview";
  actions.append(setupBtn, dryBtn, previewBtn);
  const panel = ProgressPanel({
    label: "Setting up your device",
    onCancel: () => {
      void (async () => {
        try {
          await o.api()?.cancel();
        } catch {
          // The request never reached main: let the user press Cancel again.
          panel.update({
            pct: 0,
            status: "stalled",
            message: "Couldn't ask the setup to stop. Press Cancel again.",
          });
        }
      })();
    },
    onRetry: () => {
      panel.reset();
      void scan();
    },
  });
  goStep.append(el("h2", "media-step-label", "3. Set it up"), why, actions, panel.root);

  // ── 4. completion ──
  const complete = CompletionPanel();
  const undoBtn = el("button", "btn-ghost", "Put those back");
  undoBtn.type = "button";
  undoBtn.dataset.action = "undo";
  const logBtn = withIcon(el("button", "btn-ghost", "Open the log file"), "external-link");
  logBtn.type = "button";
  logBtn.dataset.action = "open-log";
  let logPath = "";

  // ── and the apps only the Play Store has ──
  const store = PlayStoreList({
    device: () => expected().name,
    open: async (appId) => {
      const api = o.api();
      return api && serial
        ? api.openStore(serial, appId)
        : { ok: false, error: api ? PLAN_FAILED : NO_BRIDGE };
    },
    check: async () => {
      const api = o.api();
      const target = serial;
      if (!api || !target) return { ok: false, error: api ? PLAN_FAILED : NO_BRIDGE };
      // The person's own Play Store apps are asked after by package.
      const own = (plan?.steps ?? []).flatMap((s) => {
        const pkg = s.app ? storeAppPackage(s.app.id) : null;
        return pkg ? [pkg] : [];
      });
      const found = await api.checkStore(target, own);
      // The plan follows the device, so what is left to do stays true.
      if (found.ok && plan && serial === target) {
        const there = new Set(found.installed);
        plan = {
          ...plan,
          steps: plan.steps.map((s) =>
            s.app?.source.kind === "play"
              ? { ...s, status: there.has(s.app.id) ? ("done" as const) : ("todo" as const) }
              : s,
          ),
        };
        sync();
      }
      return found;
    },
  });

  // ── and Obtainium's own settings, for a token ──
  // The apps bootible hands Obtainium carry the token. Obtainium's settings are
  // the only place that also covers apps the person adds there, and nothing
  // sent to Obtainium can set them, so bootible types it in as a keyboard would.
  const tokens = el("section", "media-step obtainium-tokens");
  tokens.hidden = true;
  const tokensTitle = el("h2", "media-step-label", "Put your token in Obtainium's settings");
  const tokensNote = el("p", "store-note");
  const tokenActions = el("div", "media-actions");
  const tokensSaid = el("p", "store-count");
  tokensSaid.setAttribute("role", "status");
  tokensSaid.setAttribute("aria-live", "polite");
  tokens.append(tokensTitle, tokensNote, tokenActions, tokensSaid);
  const TOKEN_FIELDS = [
    { key: "githubToken", site: "GitHub" },
    { key: "gitlabToken", site: "GitLab" },
  ] as const;
  let tokensShown = "";

  root.append(connectStep, planStep, goStep, complete.root, store.root, tokens);

  const expected = (): { id: string; name: string } => {
    const device = o.device();
    return { id: device.id, name: device.name || "device" };
  };
  const ready = (): AdbDevice[] =>
    link.kind === "devices" ? link.devices.filter((d) => d.state === "device") : [];
  const keyFor = (target: string | null): string =>
    `${target ?? ""}\n${JSON.stringify(o.config())}`;
  /** The connected device is the one picked in bootible. */
  const recognised = (): boolean => plan?.device?.id === expected().id && plan.facts !== null;
  /** The steps a run does itself: the Play Store's apps are the person's. */
  const runSteps = (): AndroidPlanStep[] => plan?.steps.filter((s) => s.kind !== "store") ?? [];
  const todo = (): number => runSteps().filter((s) => s.status === "todo").length;
  const storeLeft = (): number =>
    playStoreApps(plan?.steps ?? []).filter((app) => !app.installed).length;

  /** What the connected device is, once it has been read. */
  const identity = (): string => {
    const facts = plan?.facts;
    if (!facts) return "";
    // Many models already start with the maker's name ("AYN Thor").
    const about = facts.model.toLowerCase().startsWith(facts.manufacturer.toLowerCase())
      ? facts.model
      : `${facts.manufacturer} ${facts.model}`.trim();
    return facts.androidVersion ? `${about}, Android ${facts.androidVersion}` : about;
  };

  /** Why "Set it up" can't be pressed right now, or "" when it can. */
  const blocked = (): string => {
    if (run) return "";
    if (link.kind === "checking") return "Looking for your device…";
    if (link.kind === "installing") return "Downloading ADB…";
    if (link.kind === "no-adb") return "Download ADB first, so bootible can talk to the device.";
    if (link.kind === "failed")
      return "bootible couldn't check for your device. Press Retry above.";
    if (link.devices.length === 0) return `Connect your ${expected().name} with a USB cable first.`;
    if (!serial) return "Your device is connected but not ready. See step 1, then press Refresh.";
    if (planning) return "Checking what is already on the device…";
    if (planError) return "bootible couldn't read the device. Press Retry above.";
    if (!plan?.facts) return "Checking what is already on the device…";
    if (!recognised()) {
      return `Only your ${expected().name} can be set up. This device can be previewed with Dry run.`;
    }
    if (plan.steps.length === 0) return "Nothing to set up yet. Go back and pick apps or settings.";
    if (todo() === 0) {
      return storeLeft()
        ? "What's left comes from the Play Store. Use the list below."
        : "Everything you picked is already on the device.";
    }
    return "";
  };

  /** The list shows once everything else is done, or a setup has ended, for as
   *  long as there is something on it to install. */
  function syncStore(): void {
    const due = run === null && !planning && recognised() && (setUp || todo() === 0);
    if (due && (storeLeft() > 0 || store.shown)) store.show(playStoreApps(plan?.steps ?? []));
    else store.hide();
  }

  /** The buttons that type a token, while the picked device is connected, has
   *  Obtainium (or is getting it) and a token is set. Obtainium's settings can't
   *  be read from outside it, so a box counts as done once bootible has typed
   *  into it on this device, or the person says it already holds the token. */
  function syncTokens(): void {
    const access = obtainiumAccess(o.config().obtainium);
    const offered = TOKEN_FIELDS.filter(({ key }) => access[key]);
    const hasObtainium =
      o.config().apps.includes("obtainium") ||
      (plan?.facts?.packages.includes(OBTAINIUM_PACKAGE) ?? false);
    const due = run === null && serial !== null && recognised() && hasObtainium;
    tokens.hidden = !due || offered.length === 0;
    const device = plan?.facts?.deviceId ?? "";
    const done = (key: string): boolean => obtainiumTokenDone(device, key);
    const shown = tokens.hidden
      ? ""
      : offered.map(({ key }) => `${key}${done(key) ? " done" : ""}`).join();
    if (shown === tokensShown) return;
    tokensShown = shown;
    tokensSaid.textContent = "";
    const left = offered.filter(({ key }) => !done(key));
    const names = left.map(({ site }) => `"${site} access token"`).join(" or ");
    tokensNote.textContent = left.length
      ? `Optional. The apps bootible gave Obtainium already use your token. To use it for apps you add in Obtainium yourself, open Obtainium on your ${expected().name}, then Settings, then Source-specific, and tap ${names} so its box is ready for typing. Then press the button here: bootible types the token in over the cable. Save it on your ${expected().name}.`
      : `Done on this ${expected().name}: your ${offered.map(({ site }) => site).join(" and ")} token. bootible can't read Obtainium's settings to check, so it goes by what was done here. To type one again, tap its box in Obtainium's settings first, then press its button.`;
    /** Mark a box done and put the keyboard on its button, as drawn afresh. */
    const mark = (key: string): void => {
      markObtainiumTokenDone(device, key);
      syncTokens();
      tokenActions.querySelector<HTMLButtonElement>(`[data-action="type-${key}"]`)?.focus();
    };
    tokenActions.replaceChildren(
      ...offered.flatMap(({ key, site }) => {
        const button = el(
          "button",
          "btn-ghost",
          done(key) ? `Type my ${site} token again` : `Type my ${site} token`,
        );
        button.type = "button";
        button.dataset.action = `type-${key}`;
        button.addEventListener("click", () => {
          void (async () => {
            const api = o.api();
            const token = obtainiumAccess(o.config().obtainium)[key];
            if (!api || !serial || !token) return;
            button.disabled = true;
            const typed = await api.typeText(serial, token);
            button.disabled = false;
            if (typed.ok) mark(key);
            tokensSaid.textContent = typed.ok
              ? `Typed. Check the box on your ${expected().name} and save it there.`
              : (typed.error?.message ?? "Couldn't type on the device.");
          })();
        });
        if (done(key)) return [button];
        const have = el("button", "btn-ghost", `My ${site} token is already there`);
        have.type = "button";
        have.dataset.action = `have-${key}`;
        have.addEventListener("click", () => mark(key));
        return [button, have];
      }),
    );
  }

  function sync(): void {
    syncStore();
    syncTokens();
    const busy = run !== null;
    const reason = blocked();
    setupBtn.disabled = busy || reason !== "";
    why.textContent = reason;
    why.hidden = reason === "";
    if (reason) setupBtn.setAttribute("aria-describedby", why.id);
    else setupBtn.removeAttribute("aria-describedby");
    // A dry run reads any connected device; a preview needs none.
    dryBtn.hidden = serial === null;
    dryBtn.disabled = busy || planning || !plan?.facts;
    previewBtn.hidden = serial !== null || link.kind !== "devices";
    previewBtn.disabled = busy || planning;
    // Refresh stays enabled while it looks (disabling the focused button would
    // drop the keyboard); a second press just looks again.
    refreshBtn.disabled = busy;
    undoBtn.disabled = busy;
  }

  // ── rendering the connection ──

  const firstTime = (): HTMLElement => {
    const list = el("ol", "usb-connect-steps");
    for (const text of [
      "On the handheld, open Settings, then About, and tap Build number seven times. That turns on Developer options.",
      "In Developer options, turn on USB debugging.",
      `Plug the handheld into ${thisComputer()} with a USB cable.`,
      "Unlock it and tap Allow on the USB debugging prompt.",
    ]) {
      list.append(el("li", "", text));
    }
    return list;
  };

  const installAdb = async (): Promise<void> => {
    const api = o.api();
    if (!api) return;
    link = { kind: "installing" };
    renderLink();
    let status: AdbStatus;
    try {
      status = await api.installAdb();
    } catch {
      status = { found: false };
    }
    if (!status.found) {
      link = {
        kind: "no-adb",
        error: status.error ?? {
          message: "Couldn't download ADB. Check your connection, then try again.",
        },
      };
      renderLink();
      return;
    }
    await scan();
  };

  const noAdb = (error?: UserError): HTMLElement[] => {
    const text = el(
      "p",
      "usb-connect-text",
      `bootible talks to the handheld with ADB, Android's own debugging tool, and it isn't on ${thisComputer()} yet. bootible can download Google's copy (${adbDownloadSize()}) into its own folder. `,
    );
    // An http link: the app shell opens it in the system browser.
    const terms = el("a", "text-link", "Google's terms for it");
    terms.href = PLATFORM_TOOLS_PAGE;
    text.append(withIcon(terms, "external-link", "after"));
    const get = el("button", "btn-ghost", `Download ADB (${adbDownloadSize()})`);
    get.type = "button";
    get.dataset.action = "install-adb";
    get.addEventListener("click", () => void installAdb());
    const nodes: HTMLElement[] = [text];
    if (error) nodes.push(ErrorNote(error));
    nodes.push(get);
    return nodes;
  };

  /** How the device picked for the setup stands, once the plan has read it. */
  const selectedState = (device: AdbDevice): HTMLElement => {
    if (planError) return ErrorNote(planError, () => void check(true));
    if (planning || !plan?.facts) {
      return StatusMessage({ kind: "loading", message: `Reading ${nameOf(device)}…` });
    }
    const wifi = device.wireless ? " over Wi-Fi" : "";
    if (recognised()) {
      return StatusMessage(
        { kind: "success", message: `${expected().name} connected${wifi} (${identity()}).` },
        { live: true },
      );
    }
    // Another handheld bootible knows: say which, and how to set that one up.
    const known = plan.device ? ` Go back and pick ${plan.device.name} to set this one up.` : "";
    return StatusMessage(
      {
        kind: "warning",
        message: `This is ${identity() || nameOf(device)}, not a ${expected().name}. bootible will only preview.${known}`,
      },
      { live: true },
    );
  };

  /** The device has a Play Store and no Google account, and the person hasn't
   *  chosen to carry on without one. */
  const needsAccount = (): boolean => {
    const facts = plan?.facts;
    return (
      !!facts &&
      run === null &&
      !planning &&
      recognised() &&
      facts.googleAccount === false &&
      facts.packages.includes(PLAY_STORE_PACKAGE) &&
      !accountSkipped.has(facts.deviceId)
    );
  };

  async function openAccount(): Promise<void> {
    const api = o.api();
    const target = serial;
    if (!api || !target || run) return;
    let result: OpResult;
    try {
      result = await api.openAccount(target);
    } catch {
      result = { ok: false, error: PLAN_FAILED };
    }
    if (serial !== target) return;
    accountOpened = result.ok;
    accountError = result.ok ? null : (result.error ?? PLAN_FAILED);
    renderLink();
  }

  /** Android's own setup doesn't always ask for a Google account, and the Play
   *  Store is no use without one: say so before the setup, with a way past. */
  const accountPrompt = (): HTMLElement[] => {
    if (!needsAccount()) return [];
    const name = expected().name;
    const box = el("div", "usb-account");
    box.dataset.prompt = "google-account";
    box.append(
      StatusMessage(
        accountOpened
          ? {
              kind: "info",
              message: `Sign-in is open on your ${name}. Finish it there, then press Check again.`,
              actionLabel: "Check again",
              onAction: () => {
                accountOpened = false;
                void check(true);
              },
            }
          : {
              kind: "info",
              message: `Your ${name} isn't signed in to Google. Sign in to your Google account to use the Play Store and back up your data.`,
              actionLabel: `Open sign-in on your ${name}`,
              onAction: () => void openAccount(),
            },
        { live: true },
      ),
    );
    if (accountError) box.append(ErrorNote(accountError));
    const skip = el("button", "btn-ghost usb-account-skip", "Skip");
    skip.type = "button";
    skip.dataset.action = "skip-account";
    skip.append(el("span", "visually-hidden", " signing in to Google"));
    skip.addEventListener("click", () => {
      const id = plan?.facts?.deviceId;
      if (id) accountSkipped.add(id);
      accountOpened = false;
      accountError = null;
      renderLink();
    });
    box.append(skip);
    return [box];
  };

  function renderLink(): void {
    const nodes: HTMLElement[] = [];
    if (link.kind === "checking") {
      nodes.push(StatusMessage({ kind: "loading", message: "Looking for your device…" }));
    } else if (link.kind === "installing") {
      nodes.push(
        StatusMessage({ kind: "loading", message: `Downloading ADB (${adbDownloadSize()})…` }),
      );
    } else if (link.kind === "no-adb") {
      nodes.push(...noAdb(link.error));
    } else if (link.kind === "failed") {
      nodes.push(ErrorNote(link.error, () => void scan()));
    } else if (link.devices.length === 0) {
      nodes.push(
        StatusMessage({
          kind: "empty",
          message: `No device found. To connect your ${expected().name} for the first time:`,
        }),
        firstTime(),
      );
    } else {
      const usable = ready();
      if (usable.length > 1) {
        const cards = ChoiceCards({
          legend: "Which device to set up",
          options: usable.map((d) => ({
            id: d.serial,
            title: nameOf(d),
            description: d.wireless ? "Connected over Wi-Fi" : "Connected by USB cable",
          })),
          selected: serial ?? "",
          onChange: (id) => {
            serial = id;
            void check(true);
          },
        });
        nodes.push(cards.root);
      }
      const chosen = usable.find((d) => d.serial === serial);
      if (chosen) nodes.push(selectedState(chosen), ...accountPrompt());
      for (const device of link.devices) {
        if (device.state === "device") continue;
        nodes.push(StatusMessage({ kind: "warning", message: unusable(device) }, { live: true }));
      }
    }
    // This block is rebuilt when its state changes (a device picked, a download
    // or a retry started): keep the keyboard on it, or on Refresh beside it.
    const within = connectHost.contains(document.activeElement);
    connectHost.replaceChildren(...nodes);
    sync();
    if (within) {
      (connectHost.querySelector<HTMLElement>("input:checked, button") ?? refreshBtn).focus();
    }
  }

  // ── rendering the plan ──

  function renderPlan(): void {
    if (planning) {
      planNote.replaceChildren(
        StatusMessage({ kind: "loading", message: "Checking what is already on the device…" }),
      );
      return;
    }
    if (!plan) {
      steps.set([]);
      planNote.replaceChildren(
        StatusMessage({
          kind: "info",
          message:
            serial === null
              ? "The plan is checked as soon as your device is connected."
              : "The plan appears here once the device has been read.",
        }),
      );
      return;
    }
    steps.set(plan.steps.map(planRow));
    if (plan.steps.length === 0) {
      planNote.replaceChildren(
        StatusMessage({
          kind: "empty",
          message: "Nothing to do. Go back and pick some apps or settings.",
        }),
      );
      return;
    }
    const counts = [
      `${steps.count("todo")} to do`,
      `${steps.count("already-done")} already done`,
      `${steps.count("skipped")} skipped`,
    ].join(", ");
    planNote.replaceChildren(
      StatusMessage({
        kind: "info",
        message: plan.facts
          ? `${plural(plan.steps.length, "step")}: ${counts}.`
          : `No device connected, so this is everything bootible would do: ${plural(plan.steps.length, "step")}.`,
      }),
    );
  }

  /** Make the plan for the selected device (or, with none, a preview). Skipped
   *  when the plan on screen is already for this device and these choices. */
  async function check(force = false, target: string | null = serial): Promise<void> {
    const api = o.api();
    if (!api || run) return;
    const key = keyFor(target);
    if (!force && plan && key === planKey && !planError) {
      renderLink();
      return;
    }
    const mine = ++plans;
    planning = true;
    planError = null;
    plan = null;
    setUp = false;
    // A new plan replaces whatever the last run left on screen.
    complete.hide();
    panel.reset();
    renderPlan();
    renderLink();
    let next: AndroidPlanResult | null = null;
    let error: UserError | null = null;
    try {
      next = await api.plan(target, o.config());
    } catch {
      error = PLAN_FAILED;
    }
    if (mine !== plans) return;
    planning = false;
    // A device that answered nothing can't be planned for: it isn't ready.
    if (next && target !== null && !next.facts?.model) {
      next = null;
      error = PLAN_FAILED;
    }
    plan = next;
    planError = error;
    planKey = next ? key : "";
    renderPlan();
    renderLink();
  }

  /** Look for the device afresh. Never keeps what an earlier look found. */
  async function scan(): Promise<void> {
    if (run) return;
    const api = o.api();
    const mine = ++scans;
    link = { kind: "checking" };
    renderLink();
    let found: AdbDeviceScan;
    if (!api) {
      found = { state: "failed", devices: [], error: NO_BRIDGE };
    } else {
      try {
        found = await api.devices();
      } catch {
        found = { state: "failed", devices: [], error: SCAN_FAILED };
      }
    }
    if (mine !== scans || run) return;
    if (found.state === "no-adb") link = { kind: "no-adb" };
    else if (found.state === "failed") link = { kind: "failed", error: found.error ?? SCAN_FAILED };
    else link = { kind: "devices", devices: found.devices };

    const usable = ready();
    const before = serial;
    serial = usable.some((d) => d.serial === serial) ? serial : (usable[0]?.serial ?? null);
    if (serial === null) {
      // No device to read: a plan made for one that has gone, or a preview of
      // choices that have since changed, is stale.
      if (before !== null || plan?.facts || (plan && planKey !== keyFor(null))) {
        plan = null;
        planKey = "";
        planError = null;
        complete.hide();
      }
      renderPlan();
      renderLink();
      return;
    }
    await check();
  }

  // ── running ──

  const setRunning = (next: Run | null): void => {
    const was = run !== null;
    run = next;
    if (was !== (next !== null)) o.onRunningChange?.(next !== null);
  };

  const finish = (kind: Run, result: AndroidApplyResult): void => {
    if (result.blocked) {
      panel.update({ pct: 0, status: "error", message: result.blocked });
      return;
    }
    panel.reset();
    if (kind === "setup") setUp = true;
    const left = storeLeft();
    const device = expected().name;
    const facts: [string, string][] = result.dryRun
      ? [
          ["would run", String(steps.count("would-run"))],
          ["skipped", String(result.skipped)],
        ]
      : [
          [kind === "undo" ? "put back" : "done", String(result.ok)],
          ["skipped", String(result.skipped)],
          ["failed", String(result.failed)],
        ];
    let title: string;
    let next: string;
    if (result.dryRun) {
      title = "Dry run finished";
      next = `Nothing on the device was changed. Press Set it up when you are ready.${
        left ? ` You install ${plural(left, "app")} from the Play Store yourself, at the end.` : ""
      }`;
    } else if (kind === "undo") {
      title = result.failed ? "Some settings couldn't be put back" : "Settings put back";
      next = result.failed
        ? "The steps marked Failed above are still changed. Check the cable and try again."
        : "The settings bootible changed are back as they were. Installed apps stay installed.";
    } else if (result.cancelled) {
      title = "Setup stopped";
      next =
        "The remaining steps were skipped. Apps already installed stay on the device. Press Set it up to carry on.";
    } else if (result.failed) {
      title = `Setup finished, ${plural(result.failed, "step")} failed`;
      next = "The steps marked Failed above didn't go through. Press Set it up to try those again.";
    } else {
      title = "Setup finished";
      next = left
        ? `Next, install the apps in the list below from the Play Store. Keep your ${device} plugged in while you do.`
        : `Your ${device} is set up. You can unplug it.`;
    }
    complete.actions.replaceChildren();
    complete.status.replaceChildren();
    if (!result.dryRun && result.changed.length) {
      complete.status.append(
        el(
          "p",
          "usb-changed",
          `Settings bootible changed on the device: ${result.changed.join(", ")}.`,
        ),
      );
      complete.actions.append(undoBtn);
    }
    logPath = result.logPath ?? "";
    if (logPath && o.openLog) complete.actions.append(logBtn);
    complete.show({
      title,
      nextSteps: next,
      facts,
      tone: result.dryRun || (!result.failed && !result.cancelled) ? "success" : "attention",
    });
  };

  async function start(kind: Run): Promise<void> {
    const api = o.api();
    const target = serial;
    if (!api || run || !target) return;
    if (kind === "setup" && blocked() !== "") return;
    setRunning(kind);
    // The last run's result goes: the list shows this run from its first step.
    complete.hide();
    panel.reset();
    if (kind === "undo") steps.set([]);
    else steps.set(runSteps().map(planRow));
    const total = (): number => Math.max(steps.size, 1);
    const settled = new Set<string>();
    panel.update({
      pct: 0,
      status: "running",
      message: kind === "undo" ? "Putting settings back…" : "Reading the device…",
    });
    sync();
    const off = api.onStep((event) => {
      steps.update(stepEventRow(event));
      if (event.status === "running") {
        panel.update({
          pct: (settled.size / total()) * 100,
          status: "running",
          message: `Step ${settled.size + 1} of ${total()}: ${event.label}`,
        });
        return;
      }
      settled.add(event.id);
      // Stay "cancelling" once the user has asked to stop.
      if (panel.state === "cancelling") return;
      panel.update({
        pct: (settled.size / total()) * 100,
        status: "running",
        message: `${settled.size} of ${plural(total(), "step")} finished`,
      });
    });
    let result: AndroidApplyResult | null = null;
    let detail = "";
    try {
      result =
        kind === "undo"
          ? await api.undo(target)
          : await api.apply({ serial: target, config: o.config(), dryRun: kind === "dry-run" });
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    } finally {
      off();
    }
    setRunning(null);
    if (result) finish(kind, result);
    else panel.update({ pct: 0, status: "error", message: RUN_FAILED, detail });
    sync();
    // A real run changed the device: read it again so "Set it up" follows what
    // is left to do, without replacing the run's steps or its result on screen.
    if (kind === "dry-run") return;
    planKey = "";
    try {
      const fresh = await api.plan(target, o.config());
      if (run || serial !== target || !fresh.facts?.model) return;
      plan = fresh;
      planKey = keyFor(target);
    } catch {
      // The next look at the device makes the plan again.
    }
    sync();
  }

  refreshBtn.addEventListener("click", () => void scan());
  setupBtn.addEventListener("click", () => void start("setup"));
  dryBtn.addEventListener("click", () => void start("dry-run"));
  previewBtn.addEventListener("click", () => void check(true, null));
  undoBtn.addEventListener("click", () => void start("undo"));
  logBtn.addEventListener("click", () => {
    if (logPath) o.openLog?.(logPath);
  });

  renderPlan();
  renderLink();

  return {
    root,
    get running() {
      return run !== null;
    },
    async enter() {
      // A setup in flight keeps its progress: leaving the screen doesn't stop it.
      if (run) return;
      await scan();
    },
  };
}
