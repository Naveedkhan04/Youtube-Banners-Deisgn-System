# X (Twitter) header — trained spec

Canonical numbers live in code: [`src/core/platforms.ts`](../src/core/platforms.ts)
(`PLATFORMS.x`). Print them any time with `npm.cmd run ybds -- platforms`.
This file explains where they come from and what QA must prove. If the two ever
disagree, the code is right and this file is stale.

## Geometry

| | value |
| --- | --- |
| Delivery canvas | **1500 × 500** (X's published header size) |
| Aspect | 3 : 1 |
| Text-safe rectangle | **1300 × 380** at (100, 60) |
| Padded content box | **1220 × 300** at (140, 100) |
| QA crop `desktop` | 1500 × 500 at (0, 0) |
| QA crop `mobile` | 1500 × 380 at (0, 60) |
| Avatar keep-clear | 340 × 170 at (40, 330) |
| Export cap | 2 MB, JPEG q98 4:4:4 |

## Why these numbers

X publishes 1500 × 500 and **no safe area at all**, so half of this spec is
declared policy rather than measurement. It is written down here so it can be
argued with instead of hiding inside a prompt string.

- **1500 × 500 delivery, not 3000 × 1000.** The image tool returns roughly
  1672 × 941; a 3:1 crop of that is 1672 × 557, so 1500 × 500 is a mild
  *downscale* and stays sharp. Delivering 2× would be a fake upscale.
- **60px trimmed top and bottom** is the consistently reported vertical crop on
  narrow layouts. Measured constraint.
- **100px (6.7%) margin left and right** is a declared buffer for edge rounding
  and viewport variance. Policy, not measurement.
- **2 MB export cap** rather than X's 5 MB hard limit: X recompresses
  aggressively above ~2 MB and the fine strokes in kanji are the first casualty.

## Platform UI drawn on top

The circular profile photo straddles the header's **lower-left** edge. X web
renders the header at 600 × 200 with a 133px avatar inset 16px from the left and
roughly two thirds of it hanging below the header — scaled to 1500 × 500 that is
a ~333px circle starting ~40px in, eating the last ~165px of header height.
Reserved here as 340 × 170 at (40, 330).

Leave it **visually empty**, not merely text-free: a face or a product edge
behind a circular avatar looks broken, not layered.

## Generation

X is 3:1 but the built-in image tool returns a landscape 16:9 raster, so GPT
Image 2 composes in a 3840 × 2160 frame and only the centred band
`3840 × 1280 at (0, 440)` is delivered — about 59% of the frame height. That is
the most aggressive crop of any platform here, and the prompt says so explicitly:
the composition has to read as a wide horizontal band, not as a landscape
photograph with a subject that happens to sit near the middle.

The bleed above and below is painted as full-bleed spill and cropped away by the
same single `cover` resize that scales to 1500 × 500 — a crop and a resize, never
a design pixel.

## QA gate

`qa/<name>.mobile.jpg` (1500 × 380) decides pass or fail. It must show:

- every glyph complete, crisp and inside the frame;
- the entire head of any person, with visible margin — the band is only 380px
  tall, so portrait framing instinct fails here harder than anywhere else;
- the whole hero product silhouette, top to base;
- the lower-left avatar zone quiet and unimportant;
- strong luminance separation on every line, including the smallest.

## Sources

- [X — How to customize your profile](https://help.x.com/en/managing-your-account/how-to-customize-your-profile)
- [X (Twitter) banner size in 2026: dimensions, safe zones — Neal Schaffer](https://nealschaffer.com/twitter-banner-size/)
- [Twitter (X) cover photo size 2026 — SocialSizes](https://socialsizes.io/twitter-cover-photo-size/)
