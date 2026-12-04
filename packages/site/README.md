# @bootible/site

The public site at bootible.dev. Today it holds the logic behind the device check page: a read-only ADB check of a USB-plugged Android handheld, run from a PC browser.

- `src/readout.ts` turns raw command output into the read-out shown on screen, recognises the device against the registry, and builds the sighting that is sent.
- `src/redact.ts` builds the full text report the owner can save, with the serial and other unit-identifying values removed.

Build and check it from the repository root:

```
npm install
npm run typecheck
npx vitest run packages/site/src
```
