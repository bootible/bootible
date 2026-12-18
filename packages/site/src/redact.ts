/**
 * The saved report: every command's output in one text file, with the values that
 * identify this one unit taken out. The report is attached to public issues, so
 * removal is applied three ways: by key, by value and by shape.
 */
import { parseGetprop } from "@bootible/core/android-device";
import { CHECK_COMMANDS, type Outputs, REPORT_COMMANDS } from "./readout";

export const REMOVED = "[removed]";

/** Keys whose value identifies the unit, its owner or the network it is on. */
const IDENTIFYING_KEYS: readonly RegExp[] = [
  /serial|imei|meid|iccid|imsi|android_id|bluetooth_(address|name)|bt\.?addr|wifi.*mac|mac_?addr|device[._]?name|hostname|account|advertising_id|p2p_device_name/i,
  /(bluetooth|bt)[._]?(name|addr|address|mac)/i,
  /bdaddr|ethaddr|wlan_mac|ssid|cpuid|uuid|owner_info|proxy|private_dns|firstboot|ipaddress|passw|token|secret/i,
  /(^|[._])mac($|[._])/i,
  /\.sn$/i,
  /^dhcp\./i,
  /^net\.dns/i,
  // Seen in emulator settings files and controller listings (thor-capture reads both).
  /nickname|user_?name|login|e_?mail|unique_?id|descriptor|gsf_?id/i,
];

/** Service states ("running", "stopped") say nothing about the unit, whatever the service is called. */
const SERVICE_STATE = /^init\.svc\./;

export const identifyingKey = (key: string) =>
  !SERVICE_STATE.test(key) && IDENTIFYING_KEYS.some((pattern) => pattern.test(key));

/** Colon and dash separated MACs, and a bare run of twelve hex digits with a letter and a digit in it. */
const MAC_ADDRESS =
  /\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\b|\b[0-9a-f]{2}(?:-[0-9a-f]{2}){5}\b|\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{12}\b/gi;

/** An account name shown as an email address. */
const EMAIL_ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Values shorter than this are not hunted for elsewhere in the report. */
const MIN_VALUE_LENGTH = 6;
/** Removed values too common to hunt for: short numbers, booleans, "Android" (the
 *  Bluetooth name an AYN Thor ships with) and plain lowercase words ("running"), which
 *  would otherwise be cut out of key names too. */
const COMMON_VALUE = /^(\d{1,7}|true|false|null|android)$/i;
const PLAIN_WORD = /^[a-z]+$/;

/** The first line of a getprop entry; the entry ends on the line that closes with "]". */
const GETPROP_START = /^\[([^\]]+)\]: \[/;
const GETPROP_END = /\]\s*$/;
/** A settings entry runs from its "key=" line to the next one. */
const SETTINGS_START = /^([^=\s]+)=/;

export interface Redacted {
  text: string;
  /** Values removed by key, to be hunted for in every section. */
  removed: string[];
}

export type Redactor = (text: string) => Redacted;

/** One entry of command output: its key (none for lines before the first entry) and its lines. */
interface Entry {
  key?: string;
  lines: string[];
}

function getpropEntries(lines: readonly string[]): Entry[] {
  const entries: Entry[] = [];
  let open: Entry | undefined;
  for (const line of lines) {
    if (open) {
      open.lines.push(line);
      if (GETPROP_END.test(line)) open = undefined;
      continue;
    }
    const key = line.match(GETPROP_START)?.[1];
    const entry: Entry = { key, lines: [line] };
    entries.push(entry);
    if (key && !GETPROP_END.test(line)) open = entry;
  }
  return entries;
}

function settingsEntries(lines: readonly string[]): Entry[] {
  const entries: Entry[] = [];
  for (const line of lines) {
    const key = line.match(SETTINGS_START)?.[1];
    const last = entries.at(-1);
    if (key || !last?.key) entries.push({ key, lines: [line] });
    else last.lines.push(line);
  }
  return entries;
}

/** Replaces every identifying entry with `render(key)` and returns the values it held. */
function byKey(
  split: (lines: readonly string[]) => Entry[],
  value: (entry: string, key: string) => string,
  render: (key: string) => string,
): Redactor {
  return (text) => {
    const removed: string[] = [];
    const out = split(text.split(/\r?\n/)).map(({ key, lines }) => {
      const entry = lines.join("\n");
      if (!key || !identifyingKey(key)) return entry;
      removed.push(value(entry, key).trim());
      return render(key);
    });
    return { text: out.join("\n"), removed };
  };
}

export const redactGetprop = byKey(
  getpropEntries,
  (entry, key) => entry.slice(`[${key}]: [`.length).replace(GETPROP_END, ""),
  (key) => `[${key}]: [${REMOVED}]`,
);

export const redactSettings = byKey(
  settingsEntries,
  (entry, key) => entry.slice(`${key}=`.length),
  (key) => `${key}=${REMOVED}`,
);

/** `dumpsys display` also lists remembered cast targets and attached monitors by name. */
const DISPLAY_LINE =
  /\d{3,5}\s?x\s?\d{3,5}|density|dpi|fps|refreshRate|rotation|DisplayDeviceInfo|DisplayInfo|mDisplayId/;

const keepDisplayLines: Redactor = (text) => ({
  text: [
    "(only size and mode lines are kept)",
    ...text
      .split(/\r?\n/)
      .filter((l) => DISPLAY_LINE.test(l))
      // A display's name can be one its owner chose ("Lounge TV").
      .map((l) => l.replace(/"[^"]*"/g, `"${REMOVED}"`)),
  ].join("\n"),
  removed: [],
});

const asIs: Redactor = (text) => ({ text, removed: [] });

const REDACTORS: Record<keyof Outputs, Redactor> = {
  getprop: redactGetprop,
  packages: asIs,
  size: asIs,
  displays: keepDisplayLines,
  system: redactSettings,
  secure: redactSettings,
  global: redactSettings,
};

const COMMANDS: readonly [keyof Outputs, string][] = [
  ...Object.entries(CHECK_COMMANDS),
  ...Object.entries(REPORT_COMMANDS),
].map(([key, command]) => [key as keyof Outputs, command]);

/** The device's own serial numbers, which also turn up inside other values. */
export function serialValues(getprop: string): string[] {
  const props = parseGetprop(getprop);
  return [props["ro.serialno"], props["ro.boot.serialno"]].filter(
    (v): v is string => (v?.length ?? 0) >= MIN_VALUE_LENGTH,
  );
}

/** What the device is, not which one: its maker, model and codename. A device keeps
 *  its model as its name until its owner changes it (an AYN Thor is named "AYN Thor"),
 *  and that name must not take the model out of the whole report. */
const MODEL_KEY = /^ro\.product\.(\w+\.)?(model|manufacturer|brand|name|device)$/;
export function modelValues(getprop: string): string[] {
  return Object.entries(parseGetprop(getprop))
    .filter(([key]) => MODEL_KEY.test(key))
    .map(([, value]) => value);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One case-insensitive matcher for every value to hunt for, longest first. */
function valueMatcher(values: readonly string[]): RegExp | undefined {
  const unique = [...new Set(values)].sort((a, b) => b.length - a.length);
  return unique.length ? new RegExp(unique.map(escapeRegExp).join("|"), "gi") : undefined;
}

/** Removes the given values (those removed by key, and the serial numbers) wherever they
 *  appear, then anything shaped like a MAC or an email address. Trivially common values
 *  are not hunted for, and neither are the values in `keep` (see modelValues). */
export function scrubber(
  values: readonly string[],
  keep: readonly string[] = [],
): (text: string) => string {
  const kept = new Set(keep.map((v) => v.toLowerCase()));
  const hunted = valueMatcher(
    values.filter(
      (v) =>
        v.length >= MIN_VALUE_LENGTH &&
        !COMMON_VALUE.test(v) &&
        !PLAIN_WORD.test(v) &&
        !kept.has(v.toLowerCase()),
    ),
  );
  return (text) =>
    (hunted ? text.replace(hunted, REMOVED) : text)
      .replace(MAC_ADDRESS, REMOVED)
      .replace(EMAIL_ADDRESS, REMOVED);
}

/** One text file: a header, then each command's output under its own heading, with unit-identifying values removed. */
export function redactReport(outputs: Outputs): string {
  const byKeyed = COMMANDS.map(([key, command]) => {
    const raw = outputs[key];
    return { key, command, redacted: raw === undefined ? undefined : REDACTORS[key](raw) };
  });
  const scrub = scrubber(
    [
      ...serialValues(outputs.getprop ?? ""),
      ...byKeyed.flatMap(({ redacted }) => redacted?.removed ?? []),
    ],
    modelValues(outputs.getprop ?? ""),
  );
  const sections = byKeyed.map(({ key, command, redacted }) => {
    const body = redacted === undefined ? "not read" : scrub(redacted.text).trim() || "(no output)";
    return `## ${key}: ${command}\n${body}`;
  });
  return [
    "bootible device check report",
    `Values that identify one unit (serial number, MAC addresses, device and account names) are replaced with ${REMOVED}.`,
    "",
    ...sections.flatMap((s) => [s, ""]),
  ].join("\n");
}
