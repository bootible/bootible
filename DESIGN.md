# Design

Before building or changing UI, read this file. Behaviour rules (shared components, flows, states) live in [docs/v2/standards/ui-ux-standards.md](docs/v2/standards/ui-ux-standards.md); this file covers how the app looks and feels. Both apply to `packages/app`, and to `docs-site` and the landing page (`cloudflare/_worker.js`) wherever they carry the brand.

## Context

- **Product:** bootible sets up the device you game on (handhelds and gaming PCs; Windows, SteamOS, Android), from a PC or on the device itself.
- **Users and setting:** people setting up their own gaming device, usually once per device, ranging from non-technical to tinkerers.
- **Platform and input:** Electron on Windows 11 first, with mouse and keyboard. macOS follows, then Linux and Android so the app can run on the handheld itself with touch and a controller. Nothing built now may rule that out: sizes, focus and layout must extend to a 7-inch touch screen, and screens must not assume Windows.
- **Feel:** confident, plain, a little retro.
- **Not:** an RGB "gamer" launcher such as Armoury Crate. No neon, no glow stacks, no gradients.

## Color

Dark and light themes. The app follows the system setting; View, Theme overrides it. No raw colour values outside the two token blocks.

| Role | Token | Dark | Light |
|---|---|---|---|
| Window background | `--bg` | `#0d0e12` | `#f2f3f6` |
| Panels, cards | `--surface` | `#15171d` | `#ffffff` |
| Inputs, hover, selected rows | `--raised` | `#1d2028` | `#e8eaef` |
| Dividers (decorative only) | `--line` | `#2c303a` | `#d5d8e0` |
| Control borders (3:1 or better) | `--line-strong` | `#6b7280` | `#6b7280` |
| Primary text | `--ink` | `#eeecf3` | `#15171d` |
| Secondary text | `--dim` | `#a3a8b4` | `#474c57` |
| Hints, placeholders | `--muted` | `#858b98` | `#5c626e` |
| Brand (fills) | `--brand` | `#f5c400` | `#f5c400` |
| Brand as a line | `--brand-line` | `#f5c400` | `#7a5a00` |
| Text on brand | `--on-brand` | `#15130a` | `#15130a` |
| Success | `--success` | `#3fca6f` | `#17703a` |
| Warning | `--warning` | `#ff8a3d` | `#a04600` |
| Danger | `--danger` | `#ff6b6b` | `#bd2630` |
| Info, links | `--info` | `#6f94ff` | `#2450c8` |

- **Brand yellow** is the mark's yellow. It is used for the primary action, selected state and the focus ring, and for nothing else. It is not a label colour and not a status colour.
- **Brand as a line.** Yellow on white is under 3:1, so anything drawn as a line (focus ring, selected outline, ticks, progress) uses `--brand-line`: yellow on dark, dark amber on light. Yellow fills keep `--brand` with `--on-brand` text and a `--brand-line` border.
- **Status never rests on colour.** Green and red look the same to red-green colour-blind people, so every status has an icon or a word as well.
- **Single-colour logos follow the theme** (`logoTone` in `lib/logos.ts`): black ones are drawn white on dark, white ones black on light.
- **Semantic colours** appear only when something succeeded, needs attention, failed or is informational. Each has a `-soft` tint (the colour at 16% over `--surface`) for message backgrounds.
- **Three text greys only.** Every text colour meets 4.5:1 on all three surfaces.
- The mark's four button colours are not UI accents.

## Typography

- **Sans:** Archivo, bundled with the app (400, 600, 800). **Mono:** JetBrains Mono with the slashed zero, bundled. No font is fetched at runtime.
- Mono is for read-outs, counts, paths and eyebrow labels. Numbers that change use tabular figures.
- **Scale:** 10, 12, 13, 14, 15, 17, 22, then title `clamp(30px, 4vw, 44px)` and hero `clamp(48px, 7.5vw, 88px)`.
- **Weights:** 400, 600, 800. Line height 1.45 for body, 1 for titles.

## Surfaces

- **Radius:** 6 (chips, small buttons), 8 (inputs, buttons, rows), 12 (cards, panels), full (pills).
- **Elevation:** borders, not shadows. At most one glow per screen, on the primary action.
- **Signature element:** the panel with a mono label set into its top border.

## Spacing & layout

- **Scale:** 4, 8, 12, 16, 20, 24, 32, 40, 56.
- **Page padding:** 64, dropping to 24 under 760px wide.
- **Control heights:** 32, 40, 46. **Minimum window:** 800×560.
- **Density:** comfortable.

## Motion

- 120ms for hover and press, 160ms for state changes, 240ms at most.
- Easing `cubic-bezier(0.23, 1, 0.32, 1)`. Buttons press to scale 0.97.
- Hover effects only under `(hover: hover) and (pointer: fine)`.
- Everything stops under `prefers-reduced-motion`.

## Interaction

- **One focus ring everywhere**, on `:focus-visible`: a 2px gap in the surface colour, then 2px of `--brand`.
- **Minimum target:** 32px with a pointer, 44px with a finger or a controller. Every control takes its size from the control-height tokens, and the page raises those when `lib/input-mode` marks it `data-targets="large"`. A control with a pixel size of its own stays small on a handheld.
- **Controller:** the D-pad moves focus to the nearest control, A presses, B is Back, Menu goes to the screen's one primary button. While a controller is in use the ring is 4px, and the footer says what the buttons do.
- **On-screen keyboard:** A on a text box, or a tap on one with a finger, opens the in-app keyboard along the bottom of the window; a mouse click or a real keyboard never does. On it the D-pad moves between keys, A types, B closes, X deletes, Y is Shift (once for one capital, twice for caps), LB and RB move the cursor and Menu is Done. Each of those keys shows its button while a controller is in use. Keys are 44px or more whatever the input, and a key typed on a real keyboard closes it.
- **Short windows:** at 720px tall or less the bars, the page's top and bottom padding and the title shrink.
- **One primary button per screen.**
- Selected state never relies on colour alone.
- Every screen must hold up in Windows contrast themes and at 100% to 200% display scaling.

## Icons

- **Mark:** a brand-yellow letter B with a black inside, a diagonal cut through the bottom-left corner and a thin black edge, on a transparent background. The edge keeps it visible on light surfaces, so the one drawing is used on both themes: app icon, header, welcome screen and favicons. This is the one place yellow appears outside the primary action, selected state and focus ring.
- **Sizes:** `packages/app/build/brand/make-icons.mjs` draws the mark for each size Windows asks for (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256) with its edges on whole pixels, so nothing is scaled. Up to 80px it is the plain B; from 96px the inside carries the controller's D-pad and four coloured buttons. Never resize one size to make another: add the size to the script.
- **In the app:** the header shows the 32px drawing at 32px; the welcome screen shows the full one.
- **UI icons:** one inline-SVG set drawn with `currentColor`. No emoji and no unicode glyphs standing in for icons.

## Copy

- Plain English, UK/NZ spelling. No jargon without an explanation.
- Say what will happen before it happens. Labels name the action ("Write USB", not "Continue").
- Errors say what went wrong and what to do next. Raw system text is never shown as the message.
- The device is called by its own name, never "Ally" by default.
