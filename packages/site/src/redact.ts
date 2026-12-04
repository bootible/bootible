/**
 * The saved report: every command's output in one text file, with the values that
 * identify this one unit taken out. The report is attached to public issues, so
 * removal is applied three ways: by key, by value and by shape.
 */
import { parseGetprop } from "@bootible/core/browser";
import { CHECK_COMMANDS, type Outputs, REPORT_COMMANDS } from "./readout";

export const REMOVED = "[removed]";

/** Keys whose value identifies the unit (or its owner). */
const IDENTIFYING_KEY =
  /serial|imei|meid|iccid|imsi|android_id|bluetooth_(address|name)|bt\.?addr|wifi.*mac|mac_?addr|device_name|hostname|account|advertising_id|\bssid\b|p2p_device_name/i;

const MAC_ADDRESS = /\b[0-9a-f]{2}(:[0-9a-f]{2}){5}\b/gi;

const MIN_SERIAL_LENGTH = 6;

const GETPROP_LINE = /^\[([^\]]+)\]: \[(.*)\]\s*$/;
const SETTINGS_LINE = /^([^=\s]+)=(.*)$/;

function redactLines(text: string, line: RegExp, render: (key: string) => string): string {
  return text
    .split(/\r?\n/)
    .map((l) => {
      const key = l.match(line)?.[1];
      return key && IDENTIFYING_KEY.test(key) ? render(key) : l;
    })
    .join("\n");
}

const redactGetprop = (text: string) =>
  redactLines(text, GETPROP_LINE, (key) => `[${key}]: [${REMOVED}]`);

const redactSettings = (text: string) =>
  redactLines(text, SETTINGS_LINE, (key) => `${key}=${REMOVED}`);

/** The device's own serial numbers, which also turn up inside other values. */
function serialValues(getprop: string): string[] {
  const props = parseGetprop(getprop);
  const values = [props["ro.serialno"], props["ro.boot.serialno"]];
  return [...new Set(values)].filter((v): v is string => (v?.length ?? 0) >= MIN_SERIAL_LENGTH);
}

const HEADED: readonly [keyof Outputs, string, (text: string) => string][] = [
  ...Object.entries(CHECK_COMMANDS),
  ...Object.entries(REPORT_COMMANDS),
].map(([key, command]) => [
  key as keyof Outputs,
  command,
  key === "getprop"
    ? redactGetprop
    : ["system", "secure", "global"].includes(key)
      ? redactSettings
      : (text: string) => text,
]);

/** One text file: a header, then each command's output under its own heading, with unit-identifying values removed. */
export function redactReport(outputs: Outputs): string {
  const serials = serialValues(outputs.getprop ?? "");
  const scrub = (text: string) => {
    let out = text.replace(MAC_ADDRESS, REMOVED);
    for (const serial of serials) out = out.split(serial).join(REMOVED);
    return out;
  };
  const sections = HEADED.map(([key, command, byKey]) => {
    const raw = outputs[key];
    const body = raw === undefined ? "not read" : scrub(byKey(raw)).trim() || "(no output)";
    return `## ${key}: ${command}\n${body}`;
  });
  return [
    "bootible device check report",
    `Values that identify one unit (serial number, MAC addresses, device and account names) are replaced with ${REMOVED}.`,
    "",
    ...sections.flatMap((s) => [s, ""]),
  ].join("\n");
}
