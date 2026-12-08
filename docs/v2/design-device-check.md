---
description: Design for bootible.dev/check, a page that reads a plugged-in Android handheld over USB from the browser and lets its owner add the model to bootible's device registry
tags: [bootible, v2, design, android, adb, webusb, device-registry, privacy, site, api]
audience: { human: 50, agent: 50 }
purpose: { design: 90, plan: 10 }
---

# Device check page

*Status: approved by Gavin, 5 Dec 2026.*

## Intent

Bootible only changes an Android device it recognises (`registry/devices/*.yml`, `adb_detect`). Today the one Android entry, the AYN Thor, was written from another tool's catalogue and has never been read off a real device. Every other Android handheld is unknown.

The page lets anyone with a handheld and a PC tell bootible what their device calls itself, with one cable and two clicks, and nothing installed. Over time the answers become the device registry.

It also gives the owner something for themselves: a plain read-out of what their device is, and whether bootible already knows it.

## Goals

- A page at `bootible.dev/check`, opened on a PC, reads an Android device plugged in by USB.
- Two separate actions:
  - **Check this device** reads the device and shows the result. Nothing leaves the browser.
  - **Add to the registry** sends a short, fixed list of fields to bootible.
- The owner sees exactly what will be sent before sending it, and the list is the same every time.
- After a check, the page says whether bootible recognises the device.
- The owner can save the full read-out to a file on their own PC.

## Non-goals

- Changing anything on the device. The page only reads.
- Wireless ADB. USB only.
- A settings before-and-after comparison. The Thor capture session does that over adb from the desktop.
- Accounts, sign-in, or linking a submission to a person.
- Restyling the existing landing page, which still uses the older blue palette.
- A public view of the registry submissions.

## Anti-goals

These would make the page a failure even if it worked.

- **Anything unique to one device reaching bootible.** No serial number, Android ID, MAC address, IMEI, or account name is ever sent, logged, or stored.
- **A send the owner did not ask for.** Checking never sends. There is no analytics call carrying device data.
- **A vague privacy line.** The page names the fields it sends, not a category such as "basic device information".

## Constraints

- **Browsers.** Reading USB from a page needs WebUSB, which only Chromium browsers have (Chrome, Edge). Firefox and Safari get a message naming the browsers that work.
- **Not on the handheld itself.** A browser on the device cannot open a USB connection to its own device. Opened on a phone or handheld, the page says to open it on a PC. Chrome on a second Android device has WebUSB and may work as the host; this is untested and not promised.
- **One adb at a time.** USB debugging allows one host connection. If the bootible app, Android Studio, or an `adb` server is running on the PC, the browser cannot claim the device. The page must detect the failed claim and say what to close.
- **Device side.** The owner turns on Developer options and USB debugging, then taps Allow on the device. The page shows these steps before the first click, with the wording Android uses.
- **How the site is hosted.** `bootible.dev` is a Cloudflare Pages project serving `cloudflare/_worker.js` plus static files, with the landing page as a string inside the worker and no build step in the repo. The ADB library is an npm package, so this page needs a bundled script.
- **Look.** `DESIGN.md` applies: its colour tokens, Archivo and JetBrains Mono, one primary button per screen, status never by colour alone.

## What is read, shown, and sent

"Device ID" here means the product codename the device reports. It is the same on every unit of a model. It is not the serial number. The desktop app's `AndroidFacts.deviceId` is the serial and is a different thing; this design never uses that name for what it sends.

| Field | Source | Shown on the page | Sent |
|---|---|---|---|
| Make | `ro.product.manufacturer` | yes | **yes** |
| Model | `ro.product.model` | yes | **yes** |
| Device ID | `ro.product.device` | yes | **yes** |
| Chip | `ro.soc.model` | yes | **yes** (added 5 Dec 2026, see below) |
| Platform | `ro.board.platform` | yes | **yes** (added 5 Dec 2026, see below) |
| Screen sizes | `wm size` for each display | yes | **yes** (see below) |
| Brand, product name | `ro.product.brand`, `ro.product.name` | yes | no |
| Android version, API level | `ro.build.version.release`, `.sdk` | yes | no |
| Processor types | `ro.product.cpu.abilist` | yes | no |
| Firmware build | `ro.build.display.id`, `ro.build.version.incremental` | yes | no |
| Vendor settings app | presence of `com.odin.settings`, `com.rp.settings` | yes | no |
| Serial number | `ro.serialno` | yes, on the owner's screen only | **never** |
| All properties, packages, displays, settings | `getprop`, `pm list packages`, `dumpsys display`, `settings list` | in the saved file only | **never** |

**Screen sizes are sent as well as the three fields Gavin named.** This was Claude's proposal; Gavin approved the design with it in and did not rule on it separately, so it is the one item to confirm before the page copy is written. Gavin confirmed it on 8 December 2026: screen sizes are sent. The registry already uses resolution to separate devices that report the same model, and the Thor's codename is reportedly shared with the Odin 2 line. A screen size identifies a model, not a unit. Screens live in their own table, so dropping them later means removing one field and one table, with no change to the main rows.

**The chip and its platform are sent too.** Gavin asked for this on 5 December 2026, after reading how Project Barry's PB-OS Installer recognises handhelds. The device ID turned out not to name a model: makers reuse the chip platform's name for it, so a Retroid Pocket Nova reports device `kalama`, the Snapdragon 8 Gen 2 platform, and other handhelds on that chip can report the same. Two editions of one model can also carry different chips under the same model name (the KONKR Pocket FIT has a Snapdragon 8 Gen 3 and an 8 Elite edition). Both values are the same on every unit of an edition and identify nobody. Both are optional: Android before 12 has no `ro.soc.model`, and a value of `unknown` is left out. They live in their own table, like screens.

**Handhelds bootible can name but not set up.** `packages/core/src/known-handhelds.ts` lists the maker and model strings of handhelds that have no registry entry yet (Retroid Pocket 6, Nova and Duo, KONKR Pocket FIT, AYN Odin 2, Portal and Mini), taken from Project Barry's list. The page uses it to say "bootible recognises this as Retroid Pocket 6. It cannot set this handheld up yet." A registry entry would unlock applying a setup, so these stay out of the registry until bootible has a setup for them.

**The saved file** is written by the browser to the owner's PC. Values that identify one unit (serial, Android ID, Bluetooth and Wi-Fi addresses, IMEI properties, device and account names in `settings`) are replaced with `[removed]` before the file is written, because people attach such files to public issues. *(My call.)*

## Approaches

Three ways of getting the fields to bootible were considered.

| | A. bootible API | B. GitHub issue | C. Copy or download only |
|---|---|---|---|
| How | The page posts to `api.bootible.dev`; one row per distinct device, with a count | The page opens a pre-filled issue on the bootible repo | The owner pastes the result somewhere themselves |
| Friction | One click, no account | Needs a GitHub account | Highest; most people stop here |
| Transparency | The owner trusts the "what is sent" panel | The owner submits it in public | Total |
| Abuse | An anonymous write endpoint needs a rate limit and review | Handled by GitHub | None |
| Server work | A table, an endpoint, a rate limit | None | None |

**Chosen: A**, by Gavin on 5 Dec 2026. A registry wants volume and most handheld owners have no GitHub account.

Where the device is read was settled earlier: a PC browser over USB, because a page on the device itself cannot read a serial, a codename, or the second screen.

## Design

### Page

One page, three states.

1. **Before.** What the page does, the exact list of fields it can send, the steps to turn on USB debugging, and the primary button **Check this device**. On a browser without WebUSB, the button is replaced by the message about Chrome or Edge.
2. **Reading.** The browser's own device picker, then "Tap Allow on your device", then progress by step.
3. **Result.**
   - A read-out panel: make, model, device ID, screens, Android version, chip, firmware, serial.
   - A line saying whether bootible recognises the device, and as what.
   - **Save full report**, a secondary action.
   - A "What gets sent" panel showing the literal JSON, beside the button **Add to the registry**. After a successful send the button becomes a confirmation and cannot be pressed again for that read.

Check and send are never one click. The send button does not exist until a check has finished.

Failure states each get their own words: no device picked, Allow not tapped in time, device claimed by another adb, device unplugged mid-read, send refused, send failed. A failed send keeps the result on screen so it can be retried.

### Reading the device

The page uses Tango (`@yume-chan/adb`, `@yume-chan/adb-daemon-webusb`, with its web credential store) to open the device over WebUSB and run the read-only commands in the table above. The ADB key it generates stays in the browser's storage.

Parsing reuses `packages/core`: the property and `wm size` parsing in `android-device.ts`, and `device-match.ts` with the registry's `adb_detect` blocks for the "does bootible know this" line. The registry entries are bundled into the page at build time. Where those functions take an adb runner, the page supplies one backed by Tango so the same code serves the app and the page.

### Sending

`POST https://api.bootible.dev/api/registry/sightings`, no credentials.

```json
{ "make": "AYN", "model": "AYN Thor", "device": "odin2thor", "soc": "SM8550", "platform": "kalama", "screens": ["1920x1080", "1240x1080"] }
```

*(Example values; the real strings are unconfirmed until a Thor is read.)*

The API:
- accepts only these keys and rejects a body with any other;
- limits each string to 64 printable characters, and `screens` to four entries matching `<digits>x<digits>`;
- treats `soc` and `platform` as optional, so a page from before they were added still sends;
- normalises (trim, sort screens) and upserts one row per distinct combination, adding one to its count;
- allows the `bootible.dev` origins only;
- is rate limited per client by a mechanism that keeps no address in bootible's own storage;
- writes no request body or address to logs. This includes Cloudflare's own Workers Logs, which are on for the whole API worker (`observability.enabled` in `packages/api/wrangler.jsonc`). The builder checks what those invocation logs record. If they include the client address, the endpoint moves to its own small worker with logging off, on a path of `api.bootible.dev`, and the auth and profile logging stays as it is. *(My call.)*

### Storage

One new D1 table, added by a new migration in `packages/api/migrations`.

| Column | Meaning |
|---|---|
| `make`, `model`, `device` | The normalised fields; together the primary key |
| `count` | Times this combination was submitted |
| `first_seen`, `last_seen` | Dates, to the day |

If screen sizes are sent, they go in a second table keyed by `make`, `model`, `device`, `screens`, with its own count. Screens are kept out of the main key so that a later fix to how the second display is read does not split one model across two rows. *(My call.)*

The chip and platform go in a third table keyed by `make`, `model`, `device`, `soc`, `platform`, with its own count (migration `0004`), for the same reason: a firmware that renames its chip must not split one model across two rows.

No row records who sent it or when, beyond the day on the combination as a whole.

### What a count means

A count is submissions, not owners. Nothing about the sender is kept, so one person checking twice counts twice, and that is accepted. *(My call.)*

- The page remembers nothing about a device between visits.
- No challenge such as Turnstile is added: it would put a third-party script on a page whose promise is that nothing leaves unasked.
- The API refuses new combinations once a daily ceiling of new rows is reached, so a script cannot fill the table. Existing rows still count up.
- The maintainer judges plausibility before anything reaches the registry.

### From sightings to the registry

Submissions do not change the registry by themselves. A maintainer reads the table (by `wrangler d1` query), and writes or corrects `registry/devices/*.yml` by hand. A count from many sources is evidence; a single row is not.

## Release order

*(My call.)*

1. Build the page and the endpoint now, against staging.
2. Check it in a browser with the Android test phone already used for the app's Android work (a single-screen Android 5.1 phone). Build the first redaction list from its dumps.
3. When the Thor arrives, read it with the page, confirm how both displays are reported, and extend the redaction list.
4. Only then link the page from the landing page and docs. Until then it is reachable by URL but not announced, and if screen sizes are sent, they are sent only once step 3 is done.

## Left to the builder

- **How the bundle reaches Pages.** Check the Pages project's build settings. Either give it a build command that produces the page's script, or commit the built bundle beside `_worker.js`. Source belongs in `packages/site`, which exists as an empty stub.
- **The rate limit mechanism.** Check Cloudflare's current options (a rate limiting rule on the zone, or the Workers rate limiting binding) against the "no address in our storage" rule and pick one.
- **Staging.** `api.staging.bootible.dev` exists. Whether the site has a staging host for the page to pair with it is not known.
- **The list of unit-identifying keys** stripped from the saved file, built from a real `getprop` and `settings list` dump.
- **Second-screen read.** Which command reports both displays' sizes reliably is confirmed on the Thor when it arrives; `wm size` alone may report only the default display.
- Tests, per the repo's standards: unit tests for parsing, normalising and validation; an API test for the endpoint; the page checked in a browser against a real device.

## Verified and not

- Read in the repo: the worker and its routes, the API's routes, bindings and migrations, `android-device.ts` property names, the registry entry, `DESIGN.md`.
- Read in Tango's documentation: the WebUSB connection flow and package names.
- Not tested: any of this against a device; WebUSB behaviour when another adb holds the device; Android Chrome as the host.
