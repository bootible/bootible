import type { DeviceVerifyResult, DiscoveredDevice, UserError } from "@bootible/core";
import { ErrorNote } from "../../components/ErrorNote";
import { StatusMessage } from "../../components/StatusMessage";
import { VerifyReport } from "../../components/VerifyReport";
import { el } from "../../lib/dom";
import { onMac } from "../../lib/host";
import { session } from "../../lib/session";

const LOCAL_NETWORK_SETTINGS =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";

// ── device discovery (watch screen) ─────────────────────────────────────────
const discovered = new Map<string, DiscoveredDevice>();
// Verify results survive the 5s beacon re-renders, keyed by device IP.
const verifyResults = new Map<string, DeviceVerifyResult>();
// Which devices have their "N passed" list open, so a real re-render keeps it.
const openPassed = new Set<string>();
// What the list last showed. Each device re-beacons every 5s with the same data;
// rebuilding the cards anyway collapsed open lists and dropped text selections.
let lastRender = "";
// Set when the beacon listener couldn't start, so the screen never claims to be
// listening when it isn't.
let listenError: UserError | null = null;

/** Enter the watch screen: start the beacon listener and show what it finds, or
 *  why it couldn't start. */
export async function startWatching(): Promise<void> {
  renderDiscovered();
  let result:
    | Awaited<ReturnType<NonNullable<typeof window.bootible>["startDiscovery"]>>
    | undefined;
  try {
    result = await window.bootible?.startDiscovery?.();
  } catch {
    result = {
      ok: false,
      error: {
        message: "Couldn't start listening for your device. Try again, or reach it by its address.",
      },
    };
  }
  const next = result && !result.ok ? (result.error ?? null) : null;
  if (next?.message === listenError?.message) return;
  listenError = next;
  lastRender = ""; // force a redraw: the empty state changed
  renderDiscovered();
}

/** A Mac asks once before bootible may hear devices on the network, and after a
 *  No it hears nothing and is told nothing, so the screen says what to check. */
function localNetworkNote(): HTMLElement {
  return StatusMessage({
    kind: "info",
    message:
      "If macOS asks whether bootible can find devices on your local network, choose Allow. If your device doesn't appear, open the settings, choose Local Network and check bootible is on.",
    actionLabel: "Open Privacy & Security settings",
    onAction: () => void window.bootible?.openPath?.(LOCAL_NETWORK_SETTINGS),
  });
}

/** Render the discovered devices, the build we just made first. */
export function renderDiscovered(): void {
  const list = document.querySelector<HTMLElement>(".watch-list");
  if (!list) return;
  const devices = [...discovered.values()].sort((a, b) => Number(b.mine) - Number(a.mine));
  const wanted = session.intendedStaticIp;
  const signature = JSON.stringify([devices, [...verifyResults], wanted]);
  if (signature === lastRender && list.childElementCount > 0) return;
  lastRender = signature;
  if (devices.length === 0 && listenError) {
    // Not listening is not the same as "nothing found yet": say so, with a retry.
    list.replaceChildren(ErrorNote(listenError, () => void startWatching()));
    return;
  }
  if (devices.length === 0) {
    list.replaceChildren(
      StatusMessage({
        kind: "loading",
        message: "Listening on the network. Boot your device from the USB and it will appear here.",
      }),
      ...(onMac() ? [localNetworkNote()] : []),
    );
    return;
  }
  list.replaceChildren(
    ...devices.map((d) => {
      const card = el("div", `watch-card${d.mine ? " is-mine" : ""}`);
      const head = el("div", "watch-head");
      head.append(
        el("span", "watch-name", d.hostname || d.mac || "device"),
        el("span", `watch-status status-${d.status}`, d.status),
      );
      const detail = [d.ip, d.mine ? "this is your build" : ""].filter(Boolean).join(" · ");
      card.append(head, el("div", "watch-meta muted", detail));

      // Static-IP reconciliation: the beacon's actual IP vs what we asked for.
      if (d.mine && wanted) {
        card.append(
          StatusMessage(
            d.ip === wanted
              ? { kind: "success", message: `Fixed address ${wanted} applied.` }
              : {
                  kind: "warning",
                  message: `Asked for ${wanted} but it is on ${d.ip}. The fixed address didn't take; the device is still reachable here.`,
                },
          ),
        );
      }

      const verify = el("button", "btn-ghost watch-verify", "Verify over SSH") as HTMLButtonElement;
      verify.type = "button";
      verify.dataset.verifyIp = d.ip;
      verify.dataset.verifyUser = d.username || ""; // SSH as the device's own account
      verify.dataset.verifyOs = d.os ?? ""; // bash probe for a Deck, cmd for a ROG
      card.append(verify);

      const result = verifyResults.get(d.ip);
      if (result) {
        const report = VerifyReport(result);
        const passed = report.querySelector<HTMLDetailsElement>("details.vr-passed");
        if (passed) {
          passed.open = openPassed.has(d.ip);
          passed.addEventListener("toggle", () => {
            if (passed.open) openPassed.add(d.ip);
            else openPassed.delete(d.ip);
          });
        }
        card.append(report);
      }
      return card;
    }),
  );
}

window.bootible?.onBeaconDevice?.((d) => {
  discovered.set(d.buildId || d.mac, d);
  renderDiscovered();
});

// Verify a discovered device over SSH (key auth, no prompts).
document.addEventListener("click", (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>(".watch-verify");
  if (!btn) return;
  const ip = btn.dataset.verifyIp ?? "";
  if (!ip) return;
  const user = btn.dataset.verifyUser || undefined; // the beacon-reported account
  const os = btn.dataset.verifyOs === "linux" ? "linux" : "windows";
  btn.textContent = "Checking everything on the device…";
  btn.disabled = true;
  void (async () => {
    const result = (await window.bootible?.verifyDevice?.(ip, user, os)) ?? {
      reachable: false,
      output: "no bridge",
    };
    verifyResults.set(ip, result);
    renderDiscovered();
  })();
});
