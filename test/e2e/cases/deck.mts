import type { Case } from "./payload.mts";
import type { CaseResult } from "../lib/report.mts";
import { type Machine, needContext } from "../lib/backend.mts";
import type { Target } from "../lib/config.mts";
import { withTiKey, genDeckProvision } from "../lib/generate.mts";
import { RUN_PROVISION, linkLost, push, runBash, runRemote } from "../lib/remote.mts";
import { receiptHasOk } from "../lib/assert.mts";
import { type FailedCheck, deepVerifyChecks, verifyLine } from "../lib/deepverify.mts";
import { outputTail } from "../lib/vmcase.mts";
import { type Answer, FEEDER_PATH, FEEDER_PY, FEED_COMMAND, feedInput, readFeed } from "../lib/pty.mts";
import {
  DECKY_PLUGIN_PINS,
  type DeckConfig,
  type DeviceEntry,
  EMBEDDED_WALLPAPER_FILE,
  KEYBOARD_FIT_AUTOSTART,
  KEYBOARD_FIT_SCRIPT,
  KEYBOARD_FIT_UNIT,
  PASSWORD_REMOVED,
  deckWallpaperFile,
  normalizeDeckConfig,
} from "@bootible/core";
import { buildDeckSetup } from "@bootible/core/browser";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Something the VM can't show. A check that needs it is a skip with this
 *  reason, never a failure: a failure must mean the device is wrong. */
export interface VmLimit {
  reason: string;
  /** Deep verify checks (by id) it accounts for. */
  checks?: string[];
  /** Receipt warnings it accounts for: the start of the text after "WARN ". */
  warns?: string[];
}

/** What a case's own checks found. `skip` skips the whole case. */
interface Findings {
  failures: (string | null)[];
  limits?: VmLimit[];
  notes?: string[];
  skip?: string;
}

/** The run so far, for a case's own checks. */
interface AfterRun {
  t: Target;
  key: string;
  m: Machine;
  receipt: string;
  /** What the case's `before` command printed on the pristine VM. */
  before: string;
  /** Run setup again on the same VM with other choices. */
  rerun(config: any): Promise<{ out: string; receipt: string }>;
}

interface DeckCaseOpts {
  timeoutMs?: number;
  /** Fit the config to the VM it runs on (e.g. its own network). */
  adapt?: (config: any, m: Machine) => any;
  /** Files the app puts beside provision.sh on the stick. */
  beside?: { name: string; content: Buffer }[];
  /** Bash run on the pristine VM before setup; its output goes to `check`. */
  before?: string;
  /** The case's own checks, after setup and deep verify. */
  check?: (run: AfterRun) => Promise<Findings>;
}

/** Deep verify's failures and the receipt's warnings, less what the VM can't
 *  show. The receipt check fails on any warning, so it is a skip only when every
 *  warning in the receipt is one a limit accounts for. */
export function judge(
  receipt: string,
  failed: FailedCheck[],
  limits: VmLimit[],
): { failures: string[]; notes: string[] } {
  const warns = receipt
    .split(/\r?\n/)
    .filter((l) => l.startsWith("WARN ") && !l.includes(" step(s) had warnings"))
    .map((l) => l.slice(5));
  const limitOfWarn = (w: string) => limits.find((l) => l.warns?.some((p) => w.startsWith(p)));
  const failures: string[] = [];
  const notes = new Set<string>();
  for (const c of failed) {
    const limit = limits.find((l) => l.checks?.includes(c.id));
    if (limit) {
      notes.add(`${c.id}: ${limit.reason}`);
    } else if (c.id === "receipt" && warns.length > 0 && warns.every((w) => limitOfWarn(w))) {
      for (const w of warns) notes.add(`receipt warning "${w}": ${limitOfWarn(w)?.reason}`);
    } else {
      failures.push(verifyLine(c));
    }
  }
  return { failures, notes: [...notes] };
}

function skipped(id: string, vm: string, reason: string): CaseResult {
  return { id, vm, tier: "auto", pass: false, failures: [], skipped: reason };
}

function sha256(b: Buffer): string {
  return createHash("sha256").update(b).digest("hex");
}

function pushText(t: Target, key: string, id: string, name: string, content: string | Buffer, remote: string) {
  const tmp = join(tmpdir(), `${id.replace(/[:]/g, "_")}-${name}`);
  writeFileSync(tmp, content);
  return push(t, tmp, remote, key);
}

function deckCase(id: string, config: any, expectOk: string[], opts: DeckCaseOpts = {}): Case & { config: any } {
  const { timeoutMs = 240_000, adapt = (c: any) => c } = opts;
  return {
    id,
    vm: "bazzite",
    os: "linux",
    kind: "deck-provision",
    tier: "auto",
    timeoutMs,
    config: withTiKey(config),
    async run(ctx): Promise<CaseResult> {
      const { backend, vm } = needContext(ctx, id);
      // A dropped SSH link says nothing about the provisioner, so the case
      // runs again on a fresh VM; twice is a skip, never a failure.
      let lost = "";
      for (let attempt = 1; attempt <= 2; attempt++) {
        const m = await backend.pristine(vm);
        const t = m.target;
        const before = opts.before ? (await runBash(t, opts.before, m.key)).out : "";
        for (const f of opts.beside ?? []) await pushText(t, m.key, id, f.name, f.content, `~/${f.name}`);
        const provision = async (cfg: any) => {
          await pushText(t, m.key, id, "provision.sh", genDeckProvision(adapt(cfg, m), [m.pubkey]), "~/provision.sh");
          const r = await runBash(t, RUN_PROVISION, m.key, timeoutMs);
          const receipt = linkLost(r) ? "" : (await runBash(t, "cat ~/.bootible/receipt", m.key)).out;
          return { r, receipt };
        };
        const { r, receipt } = await provision(config);
        if (linkLost(r)) {
          lost = outputTail(r.out);
          console.log(`  ${id}: lost the SSH link to the VM (attempt ${attempt})${lost}`);
          continue;
        }
        // Deep verify reads this run's choices, so it goes before a case's own
        // checks, which may run setup again.
        const verify = await deepVerifyChecks(t, m.key, "linux");
        const found: Findings = opts.check
          ? await opts.check({
              t,
              key: m.key,
              m,
              receipt,
              before,
              rerun: async (cfg) => {
                const again = await provision(cfg);
                return { out: again.r.out, receipt: again.receipt };
              },
            })
          : { failures: [] };
        if (found.skip) return skipped(id, vm, found.skip);
        const judged = judge(receipt, verify.failed, found.limits ?? []);
        const failures = [
          r.out.includes("EXIT=0") ? null : `provision exited non-zero${outputTail(r.out)}`,
          ...expectOk.map((step) => receiptHasOk(receipt, step)),
          ...found.failures,
          verify.error ?? null,
          ...judged.failures,
        ].filter((f): f is string => !!f);
        const notes = [...(found.notes ?? []), ...judged.notes];
        return { id, vm, tier: "auto", pass: failures.length === 0, failures, ...(notes.length ? { notes } : {}) };
      }
      return skipped(id, vm, `lost the SSH link to the VM on both attempts, so the result is unknown${lost}`);
    },
  };
}

// --- What the VM can and can't show -------------------------------------

/** True when Plasma (Desktop Mode) is running on the guest. */
async function desktopRunning(t: Target, key: string): Promise<boolean> {
  return (await runBash(t, "pgrep -x plasmashell >/dev/null && echo __desktop__", key)).out.includes("__desktop__");
}

const NO_DESKTOP: VmLimit = {
  reason:
    "the VM has no Desktop Mode session, so the wallpaper can't be applied or read back from the desktop; the image itself was checked on the disk",
  checks: ["wallpaper"],
  warns: ["wallpaper: the image is at "],
};

/** A small real JPEG (64x36, one colour) for the wallpaper cases. */
export const WALLPAPER_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAkAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCGAspoAAAAAAAAAAAAAAAAAAAAAD//2Q==",
  "base64",
);

/** The wallpaper image is on the Deck, byte for byte; and, where the VM runs
 *  Desktop Mode, setup said it set it. Without Desktop Mode the "run this from
 *  Desktop Mode" warning is the expected outcome. */
async function wallpaperFindings(t: Target, key: string, receipt: string, file: string): Promise<Findings> {
  const onDeck = await runBash(t, `sha256sum "$HOME/.local/share/wallpapers/bootible-${file}" 2>/dev/null`, key);
  const failures = [
    onDeck.out.startsWith(sha256(WALLPAPER_JPEG)) ? null : `wallpaper: the image on the Deck is missing or not the one given (${onDeck.out.trim().slice(0, 80)})`,
  ];
  if (await desktopRunning(t, key)) return { failures: [...failures, receiptHasOk(receipt, "wallpaper set (Desktop Mode)")] };
  return { failures, limits: [NO_DESKTOP] };
}

// --- Decky -------------------------------------------------------------------

const DECKY_PLUGINS = ["Game Theme Music", "Emuchievements"];

/** Per plugin, as JSON lines: where it is, its version, how many starts Decky
 *  logged for it, and whether Steam's log shows its page loading. */
const DECKY_PROBE = String.raw`python3 - "$@" <<'BOOTIBLE_PY'
import glob, json, os, sys
home = os.path.expanduser("~/homebrew")
try:
    cef = open(os.path.expanduser("~/.local/share/Steam/logs/cef_log.txt"), errors="replace").read()
except Exception:
    cef = ""
for name in sys.argv[1:]:
    out = {"name": name, "dir": None, "version": None, "starts": 0, "loaded": False}
    for f in glob.glob(home + "/plugins/*/plugin.json"):
        try:
            if json.load(open(f)).get("name") != name:
                continue
        except Exception:
            continue
        d = os.path.basename(os.path.dirname(f))
        out["dir"] = d
        try:
            out["version"] = json.load(open(home + "/plugins/" + d + "/package.json")).get("version")
        except Exception:
            pass
        out["starts"] = len(glob.glob(home + "/logs/" + d + "/[0-9][0-9][0-9][0-9]-*.log"))
    out["loaded"] = ("Loaded " + name + " ") in cef or ("Loaded " + name + '"') in cef
    print("PLUGIN " + json.dumps(out))
BOOTIBLE_PY`;

interface PluginState {
  name: string;
  dir: string | null;
  version: string | null;
  starts: number;
  loaded: boolean;
}

async function deckyFindings(run: AfterRun): Promise<Findings> {
  const { t, key, before } = run;
  const log = (await runBash(t, "cat ~/.bootible/provision.log", key)).out;
  if (log.includes("probably rate-limited")) {
    return {
      failures: [],
      skip: "GitHub's API refused Decky's own installer (its hourly limit for this runner's address), so Decky's install couldn't be seen",
    };
  }
  const args = DECKY_PLUGINS.map((n) => `'${n}'`).join(" ");
  const probe = await runBash(t, `set -- ${args}\n${DECKY_PROBE}`, key);
  const states = [...probe.out.matchAll(/^PLUGIN (\{.*\})\s*$/gm)].map((m) => JSON.parse(String(m[1])) as PluginState);
  const failures: (string | null)[] = [];
  const notes: string[] = [];
  if (before.includes("__had_decky__")) notes.push("Decky was already on this VM's image, so its install from nothing wasn't seen here");
  for (const name of DECKY_PLUGINS) {
    const s = states.find((p) => p.name === name);
    if (!s?.dir) {
      failures.push(`plugin ${name}: not in ~/homebrew/plugins`);
      continue;
    }
    const pin = DECKY_PLUGIN_PINS.find((p) => p.name === name);
    if (pin) {
      // bootible swaps in the fixed build only while the store still offers the broken one.
      if (log.includes(`the store's ${name} ${pin.brokenStoreVersion} is broken; installing the fixed ${pin.version}`)) {
        if (s.version !== pin.version) failures.push(`plugin ${name}: the pinned ${pin.version} should be installed, but ${s.version ?? "no version"} is`);
      } else {
        notes.push(`plugin ${name}: the store no longer offers the broken ${pin.brokenStoreVersion}, so the pinned ${pin.version} wasn't needed (${s.version ?? "no version"} is installed)`);
      }
    }
    if (s.starts === 0) notes.push(`plugin ${name}: Decky logged no start of it in the VM, so its start wasn't seen`);
    if (!s.loaded) notes.push(`plugin ${name}: Steam loading its page needs Gaming Mode, which the VM doesn't run`);
  }
  return { failures, notes };
}

// --- Proton-GE ---------------------------------------------------------------

async function protonGeFindings(run: AfterRun): Promise<Findings> {
  const { t, key, receipt, before } = run;
  if (before.includes("GE-Proton")) {
    return { failures: [], notes: ["the VM's image already had a Proton-GE, so a fresh download wasn't seen"] };
  }
  const tag = /^ok\s+Proton-GE (GE-Proton[A-Za-z0-9._-]+) installed\s*$/m.exec(receipt)?.[1];
  if (!tag) return { failures: ["Proton-GE: the receipt has no fresh install line (\"ok   Proton-GE <tag> installed\")"] };
  const dir = await runBash(
    t,
    `for d in "$HOME/.steam/root/compatibilitytools.d/${tag}-x86_64" "$HOME/.steam/root/compatibilitytools.d/${tag}"; do
  [ -x "$d/proton" ] && [ -f "$d/compatibilitytool.vdf" ] && { echo "__ge_ok__ $d"; exit 0; }
done
echo "__ge_missing__"`,
    key,
  );
  return {
    failures: [dir.out.includes("__ge_ok__") ? null : `Proton-GE ${tag}: no proton and compatibilitytool.vdf in ~/.steam/root/compatibilitytools.d`],
    notes: ["Proton-GE: Steam listing it as a compatibility tool needs Steam running, which the VM doesn't"],
  };
}

// --- Steam keyboard fit --------------------------------------------------------

const KB_UNIT = KEYBOARD_FIT_UNIT;

/** On: the script, the autostart entry and the watcher are there, and a change to
 *  the display settings runs the script. Then setup again with the fit off takes
 *  it all away. */
async function keyboardFitFindings(run: AfterRun): Promise<Findings> {
  const { t, key } = run;
  const failures: (string | null)[] = [];
  const on = await runBash(
    t,
    `[ -x "$HOME/${KEYBOARD_FIT_SCRIPT}" ] || echo "__missing__ its script"
[ -f "$HOME/${KEYBOARD_FIT_AUTOSTART}" ] || echo "__missing__ its autostart entry"
systemctl --user is-active ${KB_UNIT}.path >/dev/null 2>&1 || echo "__missing__ a running watcher"
was="$(systemctl --user show -p ExecMainExitTimestampMonotonic --value ${KB_UNIT}.service 2>/dev/null)"
mkdir -p "$HOME/.config" && touch "$HOME/.config/kwinrc"
for i in $(seq 1 30); do
  now="$(systemctl --user show -p ExecMainExitTimestampMonotonic --value ${KB_UNIT}.service 2>/dev/null)"
  if [ -n "$now" ] && [ "$now" != 0 ] && [ "$now" != "$was" ]; then
    echo "__fired__ $(systemctl --user show -p Result --value ${KB_UNIT}.service)"
    exit 0
  fi
  sleep 1
done
echo "__not_fired__"`,
    key,
  );
  for (const m of on.out.matchAll(/^__missing__ (.*)$/gm)) failures.push(`keyboard fit on: no ${m[1]?.trim()}`);
  const fired = /^__fired__ (\S+)/m.exec(on.out)?.[1];
  if (!fired) failures.push("keyboard fit: changing the display settings didn't run its script");
  else if (fired !== "success") failures.push(`keyboard fit: its script ran on a display change but ended with ${fired}`);

  const off = await run.rerun({ ...base, keyboardFit: false });
  failures.push(
    off.out.includes("EXIT=0") ? null : `setup with the fit off exited non-zero${outputTail(off.out)}`,
    receiptHasOk(off.receipt, "Steam keyboard fit removed"),
  );
  const gone = await runBash(
    t,
    `for f in "$HOME/${KEYBOARD_FIT_SCRIPT}" "$HOME/${KEYBOARD_FIT_AUTOSTART}" "$HOME/.config/systemd/user/${KB_UNIT}.path" "$HOME/.config/systemd/user/${KB_UNIT}.service"; do
  [ -e "$f" ] && echo "__left__ $f"
done
systemctl --user is-enabled ${KB_UNIT}.path >/dev/null 2>&1 && echo "__left__ the watcher is still on"
true`,
    key,
  );
  for (const m of gone.out.matchAll(/^__left__ (.*)$/gm)) failures.push(`keyboard fit off: left behind ${m[1]?.trim()}`);
  return {
    failures,
    notes: [
      "keyboard fit: where Steam's keyboard lands, and how Steam's own windows look at 100%, need Desktop Mode with Steam and a person's eye",
    ],
  };
}

// --- The cases ---------------------------------------------------------------

const base = {
  ssh: { enabled: true, port: 22, authorizedKeys: [] },
  createSnapshot: false,
  decky: { enabled: false, plugins: [] },
  proton: { ge: false, protonUpQt: false, protontricks: false },
};

const WALLPAPER_ON_PC = "C:\\Users\\deck\\Pictures\\holiday.jpg";

export const deckCases: (Case & { config: any })[] = [
  deckCase(
    "deck:minimal",
    { ...base, createSnapshot: false, flatpakApps: ["flatseal"] },
    ["flathub ready", "flatpak apps done", "ssh ready"],
  ),
  deckCase(
    "deck:flatpak-apps",
    { ...base, flatpakApps: ["flatseal", "vlc", "discord"] },
    ["flatpak apps done"],
  ),
  deckCase(
    "deck:default-browser",
    { ...base, flatpakApps: ["chrome"], defaultBrowser: "chrome" },
    ["default browser: Chrome"],
  ),
  deckCase("deck:tailscale", { ...base, tailscale: true }, ["Trayscale installed"]),
  deckCase(
    "deck:sunshine",
    { ...base, sunshine: { enabled: true, user: "nerdz", pass: "x" } },
    ["Sunshine credentials set"],
  ),
  deckCase("deck:vnc", { ...base, vnc: true }, ["flatpak apps done"]),
  deckCase(
    "deck:static-ip",
    // The VM has only one wired NIC (no Wi-Fi), and the provisioner skips an
    // iface it can't find — so pin Ethernet to the VM's own address (the ti
    // values below; adapt swaps in the backend's). These are the values the VM
    // already has, so applying them never drops the ssh link.
    {
      ...base,
      staticIp: { iface: "ethernet", ip: "172.30.90.13", prefix: 24, gateway: "172.30.90.1", dns: "1.1.1.1" },
    },
    ["static IP"],
    { adapt: (c, m) => ({ ...c, staticIp: { iface: "ethernet", ...m.net } }) },
  ),
  deckCase("deck:stickdeck", { ...base, stickdeck: true }, ["StickDeck installed"]),
  deckCase(
    "deck:pw-flatpak",
    { ...base, passwordManagers: { managers: ["bitwarden"], method: "flatpak" } },
    ["flatpak apps done"],
  ),
  deckCase(
    "deck:pw-distrobox",
    { ...base, passwordManagers: { managers: ["bitwarden"], method: "distrobox" } },
    ["ssh ready"],
    { timeoutMs: 900_000 },
  ),
  deckCase(
    "deck:everything-on",
    {
      ...base,
      hostname: "ti-bazzite",
      flatpakApps: ["flatseal", "vlc"],
      tailscale: true,
      sunshine: { enabled: true, user: "nerdz", pass: "x" },
      vnc: true,
      stickdeck: true,
      waydroid: true,
      passwordManagers: { managers: ["bitwarden"], method: "distrobox" },
    },
    ["flatpak apps done", "ssh ready", "Trayscale installed"],
    { timeoutMs: 900_000 },
  ),
  // Hardware items 1-3: Decky from nothing, with the two plugins bootible pins.
  deckCase(
    "deck:decky",
    { ...base, decky: { enabled: true, plugins: DECKY_PLUGINS } },
    ["decky ready", ...DECKY_PLUGINS.map((n) => `plugin: ${n}`)],
    {
      timeoutMs: 900_000,
      before: `[ -e "$HOME/homebrew/services/PluginLoader" ] && echo __had_decky__; true`,
      check: deckyFindings,
    },
  ),
  // Hardware item 5: Proton-GE downloaded, not found already there.
  deckCase(
    "deck:proton-ge",
    { ...base, proton: { ge: true, protonUpQt: false, protontricks: false } },
    [],
    {
      timeoutMs: 900_000,
      before: `ls -d "$HOME"/.steam/root/compatibilitytools.d/GE-Proton* 2>/dev/null; true`,
      check: protonGeFindings,
    },
  ),
  // The wallpaper as the app's stick carries it: an image beside provision.sh.
  deckCase(
    "deck:wallpaper",
    { ...base, wallpaperPath: WALLPAPER_ON_PC },
    [],
    {
      beside: [{ name: deckWallpaperFile(WALLPAPER_ON_PC), content: WALLPAPER_JPEG }],
      check: ({ t, key, receipt }) => wallpaperFindings(t, key, receipt, deckWallpaperFile(WALLPAPER_ON_PC)),
    },
  ),
  // Hardware item 8: on, its watcher fires, then off takes it away.
  deckCase(
    "deck:keyboard-fit",
    { ...base, keyboardFit: true },
    ["the Steam keyboard fits the screen at any display scale"],
    { check: keyboardFitFindings },
  ),
  asksCase(),
];

// --- A script made on bootible.dev, run in a terminal ------------------------

/** Not the bake's password and not anyone's: the Sunshine passwords the case sets. */
const SAVED_SUNSHINE = "saved-on-phone-1";
const ASKED_SUNSHINE = "typed-at-deck-2";

const DECK_ENTRY = { id: "steam-deck", name: "Steam Deck", os: "steamos" } as DeviceEntry;

/** Which of the passwords Sunshine holds, from its salted hash
 *  (sha256 of password + salt). Prints STATE=<name>, other, or unreadable. */
const SUNSHINE_STATE_PY = String.raw`import hashlib, json, os, sys
want = json.loads(sys.stdin.readline())
try:
    state = json.load(open(os.path.expanduser("~/.var/app/dev.lizardbyte.app.Sunshine/config/sunshine/sunshine_state.json")))
except Exception:
    print("STATE=unreadable")
    sys.exit()
node = next((n for n in (state, state.get("root")) if isinstance(n, dict) and n.get("password") and "salt" in n), None)
if node is None:
    print("STATE=unreadable")
    sys.exit()
held = str(node["password"]).lower()
for name, pw in want.items():
    if hashlib.sha256((pw + str(node["salt"])).encode()).hexdigest() == held:
        print("STATE=" + name)
        sys.exit()
print("STATE=other")
`;

async function sunshineHolds(t: Target, key: string): Promise<string> {
  const r = await runRemote(
    t,
    `python3 -c '${SUNSHINE_STATE_PY}'`,
    `${JSON.stringify({ saved: SAVED_SUNSHINE, asked: ASKED_SUNSHINE })}\n`,
    key,
    30_000,
  );
  return /^STATE=(\S+)/m.exec(r.out)?.[1] ?? "unreadable";
}

const ASK_ANSWERS = (password: string): Answer[] => [
  { name: "start", match: "type the letter Y", reply: "y" },
  { name: "sudo", match: "\\[sudo\\] password for [^:\\r\\n]*: ?", reply: `${password}\n` },
  { name: "sunshine", match: "Sunshine password for [^:\\r\\n]*: ", reply: `${ASKED_SUNSHINE}\n` },
  { name: "close", match: "Press any key to close\\.", reply: "x" },
];

/** Hardware items 1, 7 and 17's script half. The script made on bootible.dev,
 *  with a Desktop Mode wallpaper and a Sunshine password saved in the account,
 *  run in a terminal with sudo asking for the password as on a real Deck. The
 *  first run sets the saved password without asking and takes it out of the file;
 *  a second run of the same file finds it gone and asks. */
function asksCase(): Case & { config: any } {
  const id = "deck:asks";
  const timeoutMs = 900_000;
  const choices = { ...base, flatpakApps: [], sunshine: { enabled: true, user: "deck" } };
  return {
    id,
    vm: "bazzite",
    os: "linux",
    kind: "deck-provision",
    tier: "auto",
    timeoutMs,
    config: withTiKey(choices),
    async run(ctx): Promise<CaseResult> {
      const { backend, vm } = needContext(ctx, id);
      let lost = "";
      for (let attempt = 1; attempt <= 2; attempt++) {
        const m = await backend.pristine(vm, { sudoAsks: true });
        const { target: t, key } = m;
        const osId = (await runBash(t, '. /etc/os-release; echo "__id__ $ID"', key)).out.match(/__id__ (\S*)/)?.[1];
        if (osId !== "steamos") {
          return skipped(id, vm, `a script made on bootible.dev runs only on SteamOS, and this VM is ${osId || "unknown"}`);
        }
        if (!m.password) return skipped(id, vm, "this backend doesn't know the account's password, so it can't answer the sudo question");
        if ((await runBash(t, "sudo -n true 2>/dev/null && echo __nopasswd__; true", key)).out.includes("__nopasswd__")) {
          return skipped(id, vm, "sudo on this VM needs no password, so there is no question to answer");
        }

        const config: DeckConfig = normalizeDeckConfig(withTiKey(choices, [m.pubkey]));
        const setup = buildDeckSetup(config, DECK_ENTRY, "14 December 2026", WALLPAPER_JPEG.toString("base64"), SAVED_SUNSHINE);
        await pushText(t, key, id, setup.filename, setup.content, `~/${setup.filename}`);
        await pushText(t, key, id, "feed.py", FEEDER_PY, FEEDER_PATH);
        const feed = () =>
          runRemote(
            t,
            FEED_COMMAND,
            feedInput({ argv: ["bash", "-l", setup.filename], answers: ASK_ANSWERS(m.password as string), timeoutSec: timeoutMs / 1000 - 30 }),
            key,
            timeoutMs,
          );
        const receipt = async () => (await runBash(t, "cat ~/.bootible/receipt", key)).out;

        const first = await feed();
        if (linkLost(first)) {
          lost = outputTail(first.out);
          console.log(`  ${id}: lost the SSH link to the VM (attempt ${attempt})${lost}`);
          continue;
        }
        const failures: (string | null)[] = [];
        const notes = ["the VM has no Deck controller, so the start question was answered with the Y key, not A"];
        const one = readFeed(first.out);
        const r1 = await receipt();
        failures.push(
          one.exit === 0 ? null : `first run exited ${one.exit ?? "without finishing"}${outputTail(first.out)}`,
          one.asked?.start === 1 ? null : "first run: it didn't ask before starting",
          (one.asked?.sudo ?? 0) >= 1 ? null : "first run: the sudo password question never came",
          first.out.includes("Sorry, try again") ? "first run: sudo refused the VM's password" : null,
          one.asked?.sunshine === 0 ? null : "first run: it asked for the Sunshine password, though one was saved",
          receiptHasOk(r1, "Sunshine credentials set"),
          receiptHasOk(r1, PASSWORD_REMOVED),
        );
        const saved64 = Buffer.from(SAVED_SUNSHINE, "utf8").toString("base64");
        const file = await runBash(
          t,
          `f="$HOME/${setup.filename}"
grep -qx "BOOTIBLE_SUN_B64=''" "$f" && echo __emptied__
grep -qF '${saved64}' "$f" && echo __still_there__
grep -qF '${SAVED_SUNSHINE}' "$f" && echo __still_there__
true`,
          key,
        );
        failures.push(
          file.out.includes("__emptied__") ? null : "first run: the script's password line wasn't emptied",
          file.out.includes("__still_there__") ? "first run: the saved Sunshine password is still in the script's file" : null,
        );
        const held1 = await sunshineHolds(t, key);
        if (held1 === "unreadable" || held1 === "other") notes.push(`first run: couldn't read which password Sunshine holds (${held1})`);
        else if (held1 !== "saved") failures.push(`first run: Sunshine holds the ${held1} password, not the saved one`);
        const wallpaper = await wallpaperFindings(t, key, r1, EMBEDDED_WALLPAPER_FILE);

        const second = await feed();
        if (linkLost(second)) {
          lost = outputTail(second.out);
          console.log(`  ${id}: lost the SSH link to the VM on the second run (attempt ${attempt})${lost}`);
          continue;
        }
        const two = readFeed(second.out);
        const r2 = await receipt();
        failures.push(
          two.exit === 0 ? null : `second run exited ${two.exit ?? "without finishing"}${outputTail(second.out)}`,
          two.asked?.sunshine === 1 ? null : "second run: it didn't ask for the Sunshine password once the saved one was gone",
          receiptHasOk(r2, "Sunshine credentials set"),
          r2.includes(PASSWORD_REMOVED) ? "second run: it says it removed a password, but none was left to remove" : null,
        );
        const held2 = await sunshineHolds(t, key);
        if (held2 === "saved") failures.push("second run: Sunshine still holds the saved password, so the answer typed at the question didn't reach it");
        else if (held2 !== "asked") notes.push(`second run: couldn't read which password Sunshine holds (${held2})`);

        const verify = await deepVerifyChecks(t, key, "linux");
        const judged = judge(r2, verify.failed, wallpaper.limits ?? []);
        const all = [...failures, ...wallpaper.failures, verify.error ?? null, ...judged.failures].filter((f): f is string => !!f);
        const allNotes = [...notes, ...judged.notes];
        return { id, vm, tier: "auto", pass: all.length === 0, failures: all, notes: allNotes };
      }
      return skipped(id, vm, `lost the SSH link to the VM on both attempts, so the result is unknown${lost}`);
    },
  };
}
