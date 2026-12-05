# Hero image brief

The new bootible.dev page (`getNewSitePage()` in `cloudflare/_worker.js`) uses three images made from this prompt, one per device: `cloudflare/hero-ally.webp`, `cloudflare/hero-deck.webp` and `cloudflare/hero-thor.webp`. The device row under the hero switches between them. They are 1792 x 1008.

## Size and layout

- 2880 x 1620 pixels (16:9), landscape.
- The handheld sits right of centre and fills roughly the right 55% of the frame.
- The left 40% is empty and dark. The headline and buttons sit there.
- The bottom 20% is dark floor. The "Choose your device" row sits there.
- Background colour at the edges: very dark warm black, `#0a0907`. The page fades the image into that colour, so the edges must be close to it.
- No text, no logos, no watermarks, no brand names anywhere in the image.

## Prompt

> Cinematic product photograph of a generic handheld gaming PC, matte black, wide landscape screen with slim bezels, two thumbsticks, a d-pad on the left and four round face buttons on the right, with no logos, no text and no brand markings. The device sits at a slight three-quarter angle, right of centre, on a dark matte surface that shows a soft reflection.
>
> A vivid pixel-art landscape glows on the screen: a golden sunset over mountains, pine forest and a lake. The scene breaks out of the top of the screen in 3D, with pixel-art trees, cliffs and clouds rising above the device.
>
> Colour palette: warm golden yellow (#f5c400), amber and deep orange light, on a very dark warm black background (#0a0907). A golden rim light on the device edges and a soft yellow glow on the surface beneath it. No purple, no cyan, no blue.
>
> The left 40% of the frame is empty, dark and uncluttered. Shallow depth of field, studio lighting, high detail, 16:9.

## If the generator supports a negative prompt

> text, letters, logo, watermark, brand name, button labels, Steam, ROG, Xbox, Nintendo, PlayStation, purple, cyan, hands, people, extra buttons, distorted screen

## Two things to check on the result

- It should not look like one specific real product. A generic handheld keeps the page honest for every device bootible supports, and avoids using another company's design.
- The button letters in your first reference (A, B, X, Y) are easy for a generator to garble. Blank buttons look cleaner.
