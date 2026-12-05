# @bootible/site

The public site at bootible.dev. Today it holds the logic behind the device check page: a read-only ADB check of a USB-plugged Android handheld, run from a PC browser.

- `src/readout.ts` turns raw command output into the read-out shown on screen, recognises the device against the registry, and builds the sighting that is sent.
- `src/redact.ts` builds the full text report the owner can save, with the serial and other unit-identifying values removed.
- `src/adb.ts` opens the device over WebUSB with Tango; `src/failures.ts` maps what goes wrong to the words the owner sees.
- `src/main.ts`, `src/index.html` and `src/check.css` are the page itself.

`npm run build -w @bootible/site` bundles the page into `cloudflare/check/`, which is committed because the Pages project has no build command. The output is the same on every machine; CI rebuilds it and fails if the committed copy differs, so rebuild and commit it with any change here.

Build and check it from the repository root:

```
npm install
npm run typecheck
npx vitest run packages/site/src
```
