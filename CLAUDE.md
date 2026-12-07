# Bootible Project Instructions

## Core Design Principle

**CRITICAL**: The purpose of this project is to minimise typing on devices with on-screen keyboards (Steam Deck, ROG Ally).

bootible is an app (`packages/app`, built on `packages/core`). The person chooses what they want in the app and it sets the device up. Nothing a person does should need:

- A repository of their own
- A hand-edited config file
- Environment variables, full paths, flags or parameters typed on the device

If a change makes the person type on the handheld, the implementation is wrong. Fix the app, not the instructions.

## The v1 one-line commands are retired

`bootible.dev/deck`, `/rog` and `/android` (and their `-beta` forms) used to serve setup scripts that cloned this repository and a private config repository. They now return a short notice from `cloudflare/_worker.js`, and `targets/deck.sh` is the same notice for Decks set up the old way. Do not bring back the private-repo setup, the GitHub device-code sign-in or the log push. Signing in to a bootible account on the handheld by scanning a QR code with a phone is allowed (`docs/v2/design-web-signin.md`): nothing is typed and no repository is involved.

`config/rog-ally`, `config/steamdeck` and `config/android` hold the v1 on-device install logic. Nothing runs them at present; they are kept as the reference for the v2 runners and still read the old private-repo layout.

## UI and design

Before building or changing UI, read `DESIGN.md` (how it looks) and `docs/v2/standards/ui-ux-standards.md` (how it behaves).
