---
description: Cross-device UI/UX standards for bootible — the "same task = same experience" contract, the shared component set, and the per-feature unified patterns.
tags: [standards, ui, ux, design-system, components, cross-device]
audience: { human: 55, agent: 45 }
purpose: { reference: 55, process: 45 }
---

# UI/UX standards — bootible

The product promise: **the same conceptual task feels the same on every device.** Picking apps, saving a profile, building bootable media, setting a static IP — identical layout, labels, and interaction on ROG, Deck, and every device added later. Device differences change *which capabilities are available*, never *the workflow*.

This is the contract the [cohesion review](cohesion-findings.md) found broken in six places. The rules below close them and stop the next one.

---

## The contract

> **Same task → same route, same layout, same component, same labels, same states.**
> A device that lacks a capability **disables or hides the relevant control in place, with a reason** — it does not get its own screen, its own flow, or its own widget.

Corollary: there is **no such thing** as a device-prefixed view for a shared task. `deckapps`, `deckwrite`, `deckpm`, `deckreimage` are smells. The only justified device-specific screen is a genuinely unique task (e.g. SteamOS *reimage* has no Windows equivalent) — and even then it reuses the shared components.

---

## Adding a device = composition, not design

The whole point of the shared component set: **a new device should cost ~zero frontend.** You declare what the device *is* (data); the UI assembles itself from components that already exist.

**The model — device is data, the UI is a capability registry:**

1. A device adapter declares a **capability set** (which features it supports + any parameters) — not a layout. e.g. `{ apps, network, ssh, streaming, media: ["provision", "reimage"] }`.
2. The renderer holds a **registry mapping capability → shared component** (`apps → GroupedPicker`, `network → NetworkSettings`, `ssh → SshAccessEditor`, `streaming → StreamingSettings`, `remote-access → RemoteAccessSettings`, `media → MediaBuilder`, …).
3. The Configure screen is **generated** by walking the device's capabilities and rendering each one's component, in a fixed order. No device-specific screen; no `if (device === …)` in the renderer.

**What this buys:**

- **A device whose needs are already covered → no new frontend.** Add the adapter (data) and it appears in the same flow, with the same look and behavior, for free.
- **A device with a genuinely unique need → exactly one new capability component.** Build it, register it, and it is immediately reusable by the next device that needs it. The unique cost is paid **once**, then amortized to zero. (SteamOS *reimage* is today's example; a future Boox ADB-push would be the next — each ships as a registered component, not a bespoke screen.)

**The rule that makes this hold:** a unique requirement becomes a **registered, reusable component** — never a one-off wired into a single device's screen. If you're hand-building UI "just for this device," stop: either it's an existing capability (reuse the component) or it's a new capability (make the component).

**Litmus test — "is the new device actually done?"** Could a *third* device with the same capability reuse everything you just wrote, by only declaring data? If no, you built a one-off, not a component — go back.

### Adding-a-device checklist
- [ ] The device adapter declares its **capability set** (data only — no layout).
- [ ] Every capability resolves to an **existing registered component**; the screen assembles itself.
- [ ] Any genuinely unique capability shipped as a **new registered component** (reusable), not inline in one device's view.
- [ ] **Zero `if (device === …)`** in the renderer — differences are capability *presence* + parameters.
- [ ] The device flows through the same wizard; unsupported capabilities are simply absent, or disabled-in-place with a reason.

---

## Every element earns its place

Anything rendered on a page must have a **reason to be there right now** — for *this* device, *this* capability, *this* state. There is no decorative, speculative, "maybe-later," or placeholder UI.

- An element renders only if backed by **(a)** a capability the current device declares, or **(b)** a real runtime state. **Capability-less UI is dead UI** — delete it, or gate it behind the capability.
- **Placeholders for hypothetical future devices are prohibited in the live UI.** *Example in the app today:* a "device connected" / USB-connection indicator shows for devices that have no USB-connection model — leftover scaffolding for USB-attached devices that just confuses everyone else. It must be gated behind a `usb-connection` capability, not shown by default.
- "Leave it for now" is not a reason. If something is for a future case, it lives behind a capability flag or in a branch — not on screen.
- This is the inverse of the capability registry: that decides what to **show**; this deletes everything not on that list.

**Litmus test for any element:** *which capability or state put this here?* If you can't name one, it shouldn't render.

---

## 1. Navigation & flow

1. **One wizard progression for all devices:** `Platform → Device → Configure → Media (method → write) → Done`. After the device is chosen, everyone lands on the same "Configure" step; the device only changes which capability sections appear.
2. **Routes name tasks, not devices.** `/configure/apps`, `/configure/network`, `/configure/access`, `/media/method`, `/media/write` — device context lives in state, not the route. Retire `deck*` route families.
3. **The summary rail and progression conventions are identical** across devices.

## 2. The shared component set (build once, use on every device)

These **are** the capability registry from "Adding a device" above — each capability a device declares resolves to one of these. No screen hand-builds them; each is a real component owning its own behavior, states, and accessibility — not a CSS class. The set grows only when a device introduces a genuinely new capability (and then it grows by exactly one reusable entry).

| Component | Replaces today's… | Owns |
|---|---|---|
| `Section` | `.cz-sec`, ROG sections | title, count, layout |
| `ToggleRow` | `deckCheck`, ROG toggles | label, description, `changes:` line, state |
| `Field` | scattered `.uw-select` inputs | label, input, validation message, help |
| `GroupedPicker<T>` | `renderApps` + `renderDeckApps` + `deckItemRow` | category grouping, group select/indeterminate, search, selected count, logo/description, loading/empty/error, optional detail expansion |
| `ProfileBar` | ROG profile rows + Deck toolbar | load, save-new, update, delete, dirty state, confirm, success/error, cloud-sync status |
| `NetworkSettings` | ROG static-IP field + Deck Network section | DHCP default, capability-gated static fields, shared validation |
| `SshAccessEditor` | ROG SSH tabs + Deck SSH toggle/textarea | enable, port, keys, paste, GitHub import, resulting-key preview |
| `StreamingSettings` | ROG `ra-*` rows + Deck streaming section | Sunshine host + credentials, Moonlight client, optional "also on this PC" host toggles |
| `RemoteAccessSettings` | ROG RDP row + Deck VNC/Tailscale | capability-gated remote-access toggles (RDP/VNC/VPN), disabled-in-place with a reason |
| `PasswordField` | ad-hoc password inputs | masked entry, reveal, "set on the device instead" defer, plaintext-on-media warning |
| `OnScreenKeyboard` | nothing: a controller could not type | the in-app keyboard for any text box: keys for the box's type, the box's real `input` events, scrolling the box clear, focus back on close |
| `DiskPicker` | the 3 disk renderers | enumerate, refresh, select, loading/empty/error |
| `ProgressPanel` | the 3 progress UIs | phase, %, cancel, failure, completion |
| `StatusMessage` | ad-hoc success/error text | consistent success / warning / error / retry |

**Rule:** if you need one of these and it doesn't exist yet, build the component and adopt it on **both** devices in the same change — then delete the two old implementations.

## 3. Per-feature unified patterns

These resolve the specific divergences the review found.

- **Profiles (`ProfileBar`).** Same component, same place on every device. Actions: **Load, Save new, Update, Delete**. Always show dirty state, a confirm on destructive actions, success/error, and cloud-sync status. Saving never silently overwrites without an explicit Update.
- **App selection (`GroupedPicker`).** Identical category order, row shape, group selection, search, and counts on every device. **Counts describe the visible scope** — a screen count never includes selections hidden on another screen. A separate global summary may total everything.
- **Network / static IP (`NetworkSettings`).** Default DHCP. Enabling static reveals interface + address + prefix + gateway + DNS with identical validation and explanation. **Capability nuance is allowed but must be visible, not divergent:** where a platform can infer values (ROG infers prefix/gateway/DNS from the host subnet — honoring the project's "minimize typing" principle), it shows them inferred/read-only with a reveal, in the **same component** — not a different screen or a bare single field.
- **SSH (`SshAccessEditor`).** One editor: enable, port, local keys, paste, GitHub import, and a preview of the resulting authorized keys. A saved setup keeps the public keys themselves, never their file names: keys that aren't this computer's are listed as "From another computer", and loading a setup never ticks this computer's keys. Hide only capabilities the target genuinely can't do.
- **Streaming — organized by role, not product.** "Stream **from** this device" (Sunshine server, with its credentials shown beneath it), "Play streams **on** this device" (Moonlight/Chiaki clients), "Also install on this computer" (host option). **Remote access (SSH/RDP/VNC/VPN) is a separate concept from streaming** and lives under access/networking on every device.
- **Building media — one shell, same steps everywhere:**
  1. Choose outcome → 2. Choose image/source (if required) → 3. Choose target drive → 4. **Review the exact destructive action** (names the disk, states all data is erased) → 5. Confirm erase → 6. Write with progress + cancel → 7. Shared completion panel (eject status + device-specific *next steps*).
  Device differences (Windows ISO vs SteamOS image vs Deck reimage-vs-provision) are options *within* this shell, not separate screens.

## 4. States & feedback

4. **Every async surface has four states:** loading, populated, empty, error-with-retry. Never render an empty success state for a failure.
5. **Every destructive action** requires explicit confirmation and stays disabled until a valid target is selected. The confirmation names the target and states the consequence.
6. **Every successful write ends in the shared completion panel** — not a completion encoded only in a progress caption.
7. **Terminology is stable across platforms:** "profile", "apps", "network", "SSH access", "build media", "target drive", "erase". No device-specific synonyms for the same thing.

## 5. Design system

8. **Tokens cover the whole system, not just color.** Spacing, radius, type scale, control height, focus ring, and semantic colors (success/warning/destructive) are tokens. New raw values (hex, px) outside the token file are prohibited — add a token first. (Today only colors are tokenized; `--mut` is referenced but undefined — fix.)
9. **Shared CSS classes alone do not satisfy consistency** — behavior must come from the shared component (§2). Matching `.cz-*` styling with re-implemented behavior is a finding, not parity.
10. **Accessibility is part of component parity.** Shared controls carry consistent labels, focus order, `aria` state, and error association. A control isn't "done" on a second device until its a11y matches the first.

## 6. Mouse, finger and controller

11. **Every screen works with a mouse, a finger and a game controller, with no code of its own for any of them.** `lib/input-mode` marks the page for a finger or a controller and `lib/controller` moves focus between whatever can take focus. A screen that needs its own controller handling is a finding.
12. **A control is 44px or more with a finger or a controller.** It gets there by taking its size from the control-height tokens. A control with its own pixel size, or a tick box outside a label, stays small.
13. **Every control can be reached with the D-pad**, from the screen's first control, in the layout as drawn. Controls inside something closed or hidden are not reachable and must not be.
14. **A screen has one primary button** (`.btn-primary`), which is where Menu goes, and its way back is marked `data-back`, which is what B presses. A bar that stays in view while the page scrolls (the title bar, the notices, Back and Continue) is marked `data-pinned`, so the D-pad goes through the page before it reaches the bar.
15. **A text box needs nothing of its own to be typed in with a controller or a finger.** `components/OnScreenKeyboard` opens for any text box when A is pressed on it or a finger taps it, and picks its keys from the box's `type` and `inputmode`. A password box's Show button names the box in `aria-controls`, so the keyboard's Show key can work it.
16. **What the system shows outside the app (the Windows permission prompt) cannot be driven by the app's controller.** Say so before it appears, in words that fit what the person is holding.

---

## Definition of done — the cross-device UX check

A user-facing change is not complete until:

- [ ] The task uses the **shared component(s)** from §2 — no hand-built duplicate.
- [ ] The **same task** renders the **same layout/labels/states** on every device that supports it.
- [ ] Capability differences are **disabled-in-place with a reason**, not a new screen/flow/widget.
- [ ] The feature was **reviewed side-by-side on ROG and Deck** (the same task, both devices) — including a profile round-trip and, for media, a completion panel.
- [ ] All four async states exist; destructive actions confirm and name the target.
- [ ] No new device-prefixed route/view for a shared task.
- [ ] With the page marked for a finger (`data-targets="large"`), no control is under 44px and every control is reachable with the D-pad. `npm run test:a11y` checks this on every screen it walks.

> "A feature is not complete until cross-device UX is reviewed side by side." If you can't put the two devices' screens next to each other and see the same experience, it isn't done.

---

*Synthesized from independent Opus + Gemini + Codex reviews (see [cohesion-findings.md](cohesion-findings.md) for provenance and evidence). Pairs with [coding-standards.md](coding-standards.md).*
