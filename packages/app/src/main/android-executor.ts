/**
 * The android-host executor: read a device over ADB, plan the setup, and run it.
 * No Electron imports, so it runs under vitest with a fake adb. adb.ts supplies
 * the real adb, downloads and receipt file.
 *
 * Rules it keeps:
 * - Only a device the registry identifies is changed (identifyAndroidDevice); any
 *   other device can be read and previewed. A dry run changes nothing.
 * - Every step stands alone: one that fails is reported and the rest still run.
 * - Each system setting it changes is recorded with its undo commands, so the
 *   result lists what stays changed and Undo can put it back.
 */
import {
  ANDROID_PROBES,
  type AndroidApplyRequest,
  type AndroidApplyResult,
  type AndroidConfig,
  type AndroidFacts,
  type AndroidPlanResult,
  type AndroidPlanStep,
  type AndroidSource,
  androidCatalog,
  buildAndroidPlan,
  type DeviceEntry,
  GOOGLE_SIGN_IN_COMMAND,
  hideSecrets,
  identifyAndroidDevice,
  normalizeAndroidConfig,
  type OpResult,
  obtainiumSecrets,
  parseAndroidFacts,
  parsePackages,
  playStoreCommand,
  type SetupStepEvent,
  type StoreCheckResult,
  storeAppId,
  storeAppPackage,
} from "@bootible/core";

export interface AdbResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** A system change waiting to be put back: its step and the undo commands. */
export interface ReceiptEntry {
  id: string;
  label: string;
  undo: string[];
}

export interface ExecutorDeps {
  /** Run adb with these arguments. */
  adb: (args: string[]) => Promise<AdbResult>;
  registry: () => DeviceEntry[];
  /** The APK URL for a source, or throws with a reason. `abis`: the device's
   *  processor types, preferred first (empty for a preview with no device), so a
   *  per-processor build can be picked. */
  resolveApk: (pkg: string, source: AndroidSource, abis: string[]) => Promise<string>;
  /** A short hash of a file on this PC, or null when it is not there. */
  stampFile: (path: string) => string | null;
  /** Download a URL to a local file; returns its path. */
  download: (url: string, pkg: string) => Promise<string>;
  /** Pending undos per device, keyed by AndroidFacts.deviceId. */
  readReceipt: (deviceId: string) => ReceiptEntry[];
  writeReceipt: (deviceId: string, entries: ReceiptEntry[]) => void;
  emit: (event: SetupStepEvent) => void;
  /** True once the user has asked to stop. Checked before each step: the steps
   *  not yet started are skipped, and what already ran stays (with its undo). */
  cancelled?: () => boolean;
}

/** Read everything the plan needs. Probes are read-only (see ANDROID_PROBES). */
export async function probe(deps: ExecutorDeps, serial: string): Promise<AndroidFacts> {
  const outputs: Record<string, string> = {};
  for (const [key, cmd] of Object.entries(ANDROID_PROBES)) {
    const r = await deps.adb(["-s", serial, "shell", cmd]);
    if (r.code === 0) outputs[key] = r.stdout;
  }
  return parseAndroidFacts(serial, outputs);
}

async function withUrls(
  deps: ExecutorDeps,
  steps: AndroidPlanStep[],
  abis: string[],
): Promise<AndroidPlanStep[]> {
  return Promise.all(
    steps.map(async (s) => {
      if (s.kind !== "install" || s.status !== "todo" || !s.app || s.file) return s;
      try {
        return { ...s, url: await deps.resolveApk(s.app.package, s.app.source, abis) };
      } catch (e) {
        return { ...s, sourceError: (e as Error).message };
      }
    }),
  );
}

/** The plan for a device (serial) or, with none, a preview of every step. It is
 *  shown on screen, so a token in a command is taken out of it. */
export async function planFor(
  deps: ExecutorDeps,
  serial: string | null,
  config: Partial<AndroidConfig>,
): Promise<AndroidPlanResult> {
  const plan = await planToRun(deps, serial, config);
  const secrets = obtainiumSecrets(config.obtainium);
  if (secrets.length === 0) return plan;
  return {
    ...plan,
    steps: plan.steps.map((step) =>
      step.commands
        ? { ...step, commands: step.commands.map((cmd) => hideSecrets(cmd, secrets)) }
        : step,
    ),
  };
}

/** The plan as it is run. Its commands hold any token as it is. */
async function planToRun(
  deps: ExecutorDeps,
  serial: string | null,
  config: Partial<AndroidConfig>,
): Promise<AndroidPlanResult> {
  const facts = serial ? await probe(deps, serial) : null;
  const entry = facts ? identifyAndroidDevice(deps.registry(), facts) : null;
  const wanted = normalizeAndroidConfig(config);
  const pictures = Object.values(wanted.cocoonBackgrounds).filter(Boolean);
  const stamps = Object.fromEntries(pictures.map((path) => [path, deps.stampFile(path)]));
  const steps = await withUrls(
    deps,
    buildAndroidPlan(wanted, facts, undefined, stamps),
    facts?.abis ?? [],
  );
  return { facts, device: entry ? { id: entry.id, name: entry.name } : null, steps };
}

async function shell(
  deps: ExecutorDeps,
  serial: string,
  commands: string[],
): Promise<string | null> {
  for (const cmd of commands) {
    const r = await deps.adb(["-s", serial, "shell", cmd]);
    // `settings` and `device_config` print errors but can still exit 0.
    const out = `${r.stdout}\n${r.stderr}`.trim();
    if (r.code !== 0 || /^(Error|Exception|java\.|Security)/m.test(out)) {
      return `${cmd}: ${out || `exit ${r.code}`}`;
    }
  }
  return null;
}

/** Copy a step's files to the device, then run its commands. adb makes the
 *  folders a file's path needs. */
async function copyFiles(
  deps: ExecutorDeps,
  serial: string,
  step: AndroidPlanStep,
): Promise<string | null> {
  for (const { file, to } of step.push ?? []) {
    const r = await deps.adb(["-s", serial, "push", file, to]);
    if (r.code !== 0) return `${file}: ${`${r.stdout}\n${r.stderr}`.trim() || `exit ${r.code}`}`;
  }
  return shell(deps, serial, step.commands ?? []);
}

/** Android 6 (API 23) added runtime permissions, and `install -g` with them. */
const RUNTIME_PERMISSIONS_SDK = 23;

/** An app the device can't run: a skip with the reason, not a fault. */
interface Unsupported {
  skip: string;
}

/** Why the device turned an APK down, when the refusal says it can't run it. */
function unsupportedReason(out: string, facts: AndroidFacts): string | null {
  if (out.includes("INSTALL_FAILED_NO_MATCHING_ABIS")) {
    const only32 = facts.abis.length > 0 && !facts.abis.some((a) => a.includes("64"));
    return `This app has no build for this device's ${only32 ? "32-bit " : ""}processor`;
  }
  if (out.includes("INSTALL_FAILED_OLDER_SDK")) {
    return facts.androidVersion
      ? `This app needs a newer Android than this device's Android ${facts.androidVersion}`
      : "This app needs a newer Android than this device has";
  }
  return null;
}

async function install(
  deps: ExecutorDeps,
  facts: AndroidFacts,
  step: AndroidPlanStep,
): Promise<string | Unsupported | null> {
  if (!step.app) return "No app";
  let file = step.file;
  if (!file) {
    if (!step.url) return step.sourceError ?? "No download found";
    file = await deps.download(step.url, step.app.package);
  }
  // -r replaces an older copy, -g grants its runtime permissions (older Android
  // has none, and its installer rejects the flag).
  const grant = facts.sdk >= RUNTIME_PERMISSIONS_SDK ? ["-g"] : [];
  const r = await deps.adb(["-s", facts.serial, "install", "-r", ...grant, file]);
  if (/\bSuccess\b/.test(r.stdout)) return null;
  const out = (r.stdout + r.stderr).trim();
  const reason = unsupportedReason(out, facts);
  return reason ? { skip: reason } : out || `exit ${r.code}`;
}

/** Apply (or dry-run) a setup on a device. What a step says goes to the screen
 *  and the run's log, so a token is taken out of it: a failed command names
 *  itself, and Android repeats the link it was sent. */
export async function applyAndroid(
  given: ExecutorDeps,
  req: AndroidApplyRequest,
): Promise<AndroidApplyResult> {
  const secrets = obtainiumSecrets(req.config.obtainium);
  const deps: ExecutorDeps = {
    ...given,
    emit: (event) =>
      given.emit(
        event.detail === undefined
          ? event
          : { ...event, detail: hideSecrets(event.detail, secrets) },
      ),
  };
  const result: AndroidApplyResult = {
    ok: 0,
    failed: 0,
    skipped: 0,
    dryRun: req.dryRun,
    changed: [],
  };
  const plan = await planToRun(deps, req.serial, req.config);
  if (!plan.facts?.model) {
    return { ...result, blocked: "Couldn't read the device. Is USB debugging allowed on it?" };
  }
  if (!req.dryRun && !plan.device) {
    return {
      ...result,
      blocked: `bootible doesn't recognise this ${plan.facts.model}, so it won't change it. A preview still works.`,
    };
  }

  const receipt = deps.readReceipt(plan.facts.deviceId);
  for (const step of plan.steps) {
    // The person installs these from the list at the end (openStorePage).
    if (step.kind === "store") continue;
    const base = { id: step.id, label: step.label };
    if (deps.cancelled?.()) {
      deps.emit({ ...base, status: "skipped", detail: "Cancelled before this step ran" });
      result.skipped++;
      result.cancelled = true;
      continue;
    }
    if (step.status !== "todo") {
      deps.emit({ ...base, status: "skipped", detail: step.reason });
      result.skipped++;
      continue;
    }
    if (req.dryRun) {
      const detail =
        step.kind === "install"
          ? (step.file ?? step.url ?? `No download: ${step.sourceError}`)
          : [...(step.push ?? []).map((p) => `${p.file} → ${p.to}`), ...(step.commands ?? [])].join(
              "; ",
            );
      deps.emit({ ...base, status: "would-run", detail });
      continue;
    }
    deps.emit({ ...base, status: "running" });
    let error: string | null;
    try {
      const outcome =
        step.kind === "install"
          ? await install(deps, plan.facts, step)
          : await copyFiles(deps, req.serial, step);
      if (outcome !== null && typeof outcome === "object") {
        deps.emit({ ...base, status: "skipped", detail: outcome.skip });
        result.skipped++;
        continue;
      }
      error = outcome;
    } catch (e) {
      error = (e as Error).message;
    }
    // A step cut short by the cancel reads as cancelled, not as a device fault.
    if (error && deps.cancelled?.()) {
      error = "Cancelled part-way through this step";
      result.cancelled = true;
    }
    if (error) {
      deps.emit({ ...base, status: "failed", detail: error });
      result.failed++;
      continue;
    }
    deps.emit({ ...base, status: "ok", detail: step.reason });
    result.ok++;
    // Keep the first undo recorded for a step: it holds the value from before
    // bootible ever changed it.
    if (step.undo && !receipt.some((r) => r.id === step.id)) {
      receipt.push({ id: step.id, label: step.label, undo: step.undo });
    }
  }
  if (!req.dryRun) deps.writeReceipt(plan.facts.deviceId, receipt);
  result.changed = receipt.map((r) => r.label);
  return result;
}

/** What Android's `input text` types as it is given, and a shell leaves alone:
 *  letters, digits, underscores, dots and dashes. */
const TYPEABLE = /^[\w.-]{1,255}$/;

/** Type text into whatever box is open on the device, as a keyboard would. For
 *  a token the person wants in an app's own settings, so what went wrong is said
 *  without the text or the command that held it. */
export async function typeOnDevice(
  deps: Pick<ExecutorDeps, "adb">,
  serial: string,
  text: string,
): Promise<OpResult> {
  if (!TYPEABLE.test(text)) {
    return {
      ok: false,
      error: {
        message:
          "bootible can only type letters, digits, dashes, dots and underscores this way. Type this one on the device.",
      },
    };
  }
  const r = await deps.adb(["-s", serial, "shell", `input text '${text}'`]);
  if (r.code !== 0) {
    return {
      ok: false,
      error: {
        message:
          "Couldn't type on the device. Check it is unlocked and still plugged in, then press the button again.",
      },
    };
  }
  return { ok: true };
}

const playOnly = () => androidCatalog().filter((a) => a.android?.source.kind === "play");

/** Open one app's Play Store page on the device. For an app the catalog gets
 *  from the Play Store the id comes from the screen and the package from here.
 *  One of the person's own carries its package in the id, and only a well-formed
 *  package name is taken from it. */
export async function openStorePage(
  deps: Pick<ExecutorDeps, "adb">,
  serial: string,
  appId: string,
): Promise<OpResult> {
  const listed = playOnly().find((a) => a.id === appId);
  const own = storeAppPackage(appId);
  const app = listed?.android
    ? { name: listed.name, package: listed.android.package }
    : own
      ? { name: "that app", package: own }
      : null;
  if (!app) {
    return { ok: false, error: { message: "bootible doesn't get that app from the Play Store." } };
  }
  const r = await deps.adb(["-s", serial, "shell", playStoreCommand(app.package)]);
  const out = `${r.stdout}\n${r.stderr}`.trim();
  // `am start` says so in words and can still exit 0.
  if (/unable to resolve Intent/i.test(out)) {
    return {
      ok: false,
      error: {
        message: `This device has no Play Store, so it can't install ${app.name} this way.`,
        detail: out,
      },
    };
  }
  if (r.code !== 0 || /^(Error|Exception|java\.|Security)/m.test(out)) {
    return {
      ok: false,
      error: {
        message: `Couldn't open ${app.name} on the device. Make sure it is unlocked and still plugged in, then press Install again.`,
        detail: out || `exit ${r.code}`,
      },
    };
  }
  return { ok: true };
}

/** Open Android's "add a Google account" screen on the device, for the person
 *  to sign in there. */
export async function openGoogleSignIn(
  deps: Pick<ExecutorDeps, "adb">,
  serial: string,
): Promise<OpResult> {
  const r = await deps.adb(["-s", serial, "shell", GOOGLE_SIGN_IN_COMMAND]);
  const out = `${r.stdout}\n${r.stderr}`.trim();
  // "am start" says so in words and can still exit 0.
  if (r.code !== 0 || /unable to resolve Intent|^(Error|Exception|java\.|Security)/im.test(out)) {
    return {
      ok: false,
      error: {
        message:
          "Couldn't open the sign-in screen on the device. Make sure it is unlocked and still plugged in, or add the account there under Settings, then Accounts.",
        detail: out || `exit ${r.code}`,
      },
    };
  }
  return { ok: true };
}

/** Which Play Store apps are on the device now, for the list's ticks: the
 *  catalog's, and those of the person's own packages named in `own`. */
export async function storeAppsInstalled(
  deps: Pick<ExecutorDeps, "adb">,
  serial: string,
  own: readonly string[] = [],
): Promise<StoreCheckResult> {
  const r = await deps.adb(["-s", serial, "shell", "pm list packages"]);
  const packages = new Set(parsePackages(r.stdout));
  if (r.code !== 0 || packages.size === 0) {
    return {
      ok: false,
      error: {
        message: "Couldn't check the device. Make sure it is unlocked and still plugged in.",
        detail: (r.stderr || r.stdout).trim() || `exit ${r.code}`,
      },
    };
  }
  return {
    ok: true,
    installed: [
      ...playOnly().flatMap((a) => (a.android && packages.has(a.android.package) ? [a.id] : [])),
      ...own.filter((pkg) => packages.has(pkg)).map(storeAppId),
    ],
  };
}

/** Put back every setting bootible changed on this device, the latest change first:
 *  undoing an AYN performance mode also puts back the fan mode from before it. */
export async function undoAndroid(deps: ExecutorDeps, serial: string): Promise<AndroidApplyResult> {
  const result: AndroidApplyResult = { ok: 0, failed: 0, skipped: 0, dryRun: false, changed: [] };
  const facts = await probe(deps, serial);
  const left: ReceiptEntry[] = [];
  for (const entry of [...deps.readReceipt(facts.deviceId)].reverse()) {
    const label = `Undo: ${entry.label}`;
    deps.emit({ id: entry.id, label, status: "running" });
    const error = await shell(deps, serial, entry.undo);
    if (error) {
      deps.emit({ id: entry.id, label, status: "failed", detail: error });
      result.failed++;
      left.unshift(entry);
    } else {
      deps.emit({ id: entry.id, label, status: "ok" });
      result.ok++;
    }
  }
  deps.writeReceipt(facts.deviceId, left);
  result.changed = left.map((r) => r.label);
  return result;
}
