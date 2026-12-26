/**
 * ES-DE finds an emulator by a list of Android packages it ships with. EmuDeck
 * installs its own builds of some emulators under package names of its own, which
 * that list does not hold, so ES-DE cannot start them. ES-DE also reads a rules
 * file from its own folder, before its own list: an emulator named there replaces
 * the shipped entry whole (FindRules::loadFindRules in ES-DE's SystemData.cpp).
 *
 * bootible writes that file, naming only the EmuDeck builds the device says it
 * has, each followed by the packages ES-DE shipped with (read from
 * ES-DE_3.5.0-65.apk), so the ordinary builds still start.
 *
 * Pure, no Node imports.
 */

/** One emulator EmuDeck installs as its own build. */
export interface EsdeFork {
  /** ES-DE's name for the emulator in its rules. */
  emulator: string;
  /** The emulator's name, for the person. */
  name: string;
  /** EmuDeck's build: `package/activity`, the screen ES-DE starts a game in. */
  fork: string;
  /** The entries ES-DE ships with, in its order. */
  stock: readonly string[];
}

/** EmuDeck's own builds (package names read from EmuDeck 0.995 for Android). The
 *  activities are the ones ES-DE starts in the ordinary builds: the device is
 *  asked whether each is there before it is written. */
export const ESDE_FORKS: readonly EsdeFork[] = [
  {
    emulator: "RETROARCH",
    name: "RetroArch",
    fork: "emudeck.retroarch/com.retroarch.browser.retroactivity.RetroActivityFuture",
    stock: [
      "com.retroarch.aarch64/com.retroarch.browser.retroactivity.RetroActivityFuture",
      "com.retroarch.ra32/com.retroarch.browser.retroactivity.RetroActivityFuture",
      "com.retroarch/com.retroarch.browser.retroactivity.RetroActivityFuture",
    ],
  },
  {
    emulator: "DOLPHIN",
    name: "Dolphin",
    fork: "emudeck.dolphinemu.dolphinemu/org.dolphinemu.dolphinemu.ui.main.TvMainActivity",
    stock: ["org.dolphinemu.dolphinemu/.ui.main.TvMainActivity"],
  },
  {
    emulator: "CEMU",
    name: "Cemu",
    fork: "emudeck.cemu.cemu/info.cemu.cemu.emulation.EmulationActivity",
    stock: [
      "info.cemu.cemu/info.cemu.cemu.emulation.EmulationActivity",
      "info.cemu.Cemu/info.cemu.Cemu.emulation.EmulationActivity",
    ],
  },
];

/** The folder ES-DE keeps its files in, wherever the person put it: internal
 *  storage or a card. */
const ESDE_DIR_GLOBS = "/sdcard/ES-DE /storage/*-*/ES-DE";
const RULES_FILE = "custom_systems/es_find_rules.xml";
/** The line that marks a rules file as bootible's, followed by what it holds. */
const MARK = "<!-- bootible:";

/** For a rules file bootible did not write: `own`, then a `names=` line for each
 *  EmuDeck build the file names. */
const OWN_PROBE = [
  "echo own",
  ...ESDE_FORKS.map(
    (f) => `grep -q -F '${f.fork.split("/")[0]}/' "$d/${RULES_FILE}" && echo names=${f.emulator}`,
  ),
  "true",
].join("; ");

/** Read-only: ES-DE's folder, the marking line of a rules file already there
 *  (or what one bootible did not write names), and each EmuDeck build's activity
 *  as the device resolves it. */
export const ESDE_PROBE = [
  `ls -d ${ESDE_DIR_GLOBS} 2>/dev/null | head -n 1 | while read -r d; do echo "dir=$d"; if [ -f "$d/${RULES_FILE}" ]; then grep -m1 -F '${MARK}' "$d/${RULES_FILE}" || { ${OWN_PROBE}; }; fi; done`,
  ...ESDE_FORKS.map((f) => `cmd package resolve-activity --brief -n ${f.fork} 2>/dev/null`),
  "true",
].join("; ");

/** What the device says about ES-DE and EmuDeck's builds. */
export interface EsdeFacts {
  /** ES-DE's folder ("" when it has not been set up). */
  dir: string;
  /** The rules file there: none, one of the person's own (with the ES-DE
   *  emulator names whose EmuDeck build it names), or what bootible's holds. */
  rules: { kind: "none" } | { kind: "own"; names: string[] } | { kind: "bootible"; holds: string };
  /** The ES-DE emulator names whose EmuDeck build is on the device. */
  forks: string[];
}

/** The marking line's text for these emulators. */
function holds(emulators: readonly string[]): string {
  return emulators.join(" ");
}

/** The lines the ES-DE probe prints. */
export function parseEsde(out: string): EsdeFacts {
  const lines = out.split(/\r?\n/).map((line) => line.trim());
  const dir = lines.find((line) => line.startsWith("dir="))?.slice("dir=".length) ?? "";
  const marked = lines.find((line) => line.startsWith(MARK));
  const rules: EsdeFacts["rules"] = marked
    ? { kind: "bootible", holds: marked.slice(MARK.length).replace(/-->$/, "").trim() }
    : lines.includes("own")
      ? {
          kind: "own",
          names: ESDE_FORKS.filter((f) => lines.includes(`names=${f.emulator}`)).map(
            (f) => f.emulator,
          ),
        }
      : { kind: "none" };
  // The device prints a resolved activity as `package/class`, the class in full
  // or cut short to `.Name`: the package is what tells them apart.
  const forks = ESDE_FORKS.filter((f) => {
    const pkg = `${f.fork.split("/")[0]}/`;
    return lines.some((line) => line.startsWith(pkg));
  }).map((f) => f.emulator);
  return { dir, rules, forks };
}

/** Whether a rules file bootible wrote already names exactly these emulators. */
export function esdeRulesHold(facts: EsdeFacts, emulators: readonly string[]): boolean {
  return facts.rules.kind === "bootible" && facts.rules.holds === holds(emulators);
}

/** Where the rules file goes inside ES-DE's folder. */
export function esdeRulesPath(dir: string): string {
  return `${dir}/${RULES_FILE}`;
}

/** The rules file for these emulators, a line at a time. No line holds a single
 *  quote. */
export function esdeRulesLines(emulators: readonly string[]): string[] {
  const forks = ESDE_FORKS.filter((f) => emulators.includes(f.emulator));
  return [
    '<?xml version="1.0"?>',
    `${MARK} ${holds(forks.map((f) => f.emulator))} -->`,
    "<!-- Written by bootible so ES-DE finds the emulators EmuDeck installed. -->",
    "<ruleList>",
    ...forks.flatMap((f) => [
      `    <emulator name="${f.emulator}">`,
      '        <rule type="androidpackage">',
      ...[f.fork, ...f.stock].map((entry) => `            <entry>${entry}</entry>`),
      "        </rule>",
      "    </emulator>",
    ]),
    "</ruleList>",
  ];
}
