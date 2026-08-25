# Facebook page cover photo — trained spec

Canonical numbers live in code: [`src/core/platforms.ts`](../src/core/platforms.ts)
(`PLATFORMS.facebook`). Print them any time with `npm.cmd run ybds -- platforms`.
This file explains where they come from and what QA must prove. If the two ever
disagree, the code is right and this file is stale.

## Geometry

| | value |
| --- | --- |
| Delivery canvas | **1640 × 624** (2 × the 820 × 312 desktop display box) |
| Aspect | 2.63 : 1 |
| Text-safe rectangle | **1108 × 560** at (266, 32) |
| Padded content box | **1028 × 480** at (306, 72) |
| QA crop `desktop` | 1640 × 624 at (0, 0) |
| QA crop `mobile` | 1108 × 624 at (266, 0) |
| Profile-photo keep-clear | 352 × 192 at (64, 432) |
| Export cap | 4 MB, JPEG q98 4:4:4 |

## Why these numbers

Facebook stores one upload and renders it into two different boxes:

- **desktop** 820 × 312
- **mobile** 640 × 360

We upload at 2× the desktop box, so desktop loses nothing horizontally and
retina screens get real pixels rather than an upscale.

The mobile box is proportionally *taller* (16:9) than the image, so the app
scales to fill the height and crops the sides. Visible width is therefore

```
canvasHeight × (640 / 360) = 624 × 1.778 = 1109 → 1108 (even, centres cleanly)
```

That is the honest derivation. The widely repeated "Facebook crops about 90px
from each side, safe zone 640 × 312" predates the 640 × 360 mobile box and is
the *less* conservative of the two readings (75% of width versus 68%), so this
system uses the geometric one. Anything designed to 1108px of width is safe
under both.

The 32px trimmed from the top and bottom covers the card's rounded corners, the
3px difference between the legacy 851 × 315 upload and the 820 × 312 display
box, and the gradient the mobile app lays under the page name.

## Platform UI drawn on top

The page profile picture is composited over the cover's **lower left** on
desktop: a 176px avatar inset ~32px from the left, rising ~96px above the cover's
bottom edge, all in 820-space — doubled, that is 352 × 192 at (64, 432).

That region is not cropped, it is *covered*. Content lost there reads as a
mistake rather than as a crop, so it must stay quiet background: no glyph, no
face, no logo, no focal point.

## Generation

Facebook is 2.63:1 but the built-in image tool returns a landscape 16:9 raster,
so GPT Image 2 composes in a 3840 × 2160 frame and only the centred band
`3840 × 1460 at (0, 350)` is delivered. The bands above and below it are painted
as full-bleed spill and cropped away by the same single `cover` resize that
scales to 1640 × 624 — a crop and a resize, never a design pixel.

## QA gate

`qa/<name>.mobile.jpg` is the file that decides pass or fail, exactly as on
YouTube. It must show:

- every glyph, punctuation mark and number complete, crisp and inside the frame;
- the entire head of any person — skull, hairline, both ears, jaw, chin — with
  visible margin;
- the whole hero product silhouette, top to base;
- nothing important inside the profile-photo rectangle;
- strong luminance separation on every line, including the smallest.

A clipped character or a sliced head is a regeneration trigger, never something
to patch locally.

## Sources

- [Meta — Cover photo help](https://www.facebook.com/help/125379114252045)
- [Facebook cover photo size: the complete 2026 guide — ContentStudio](https://contentstudio.io/blog/facebook-cover-photo-size)
- [Facebook Cover Photo Size 2026 — SocialSizes](https://socialsizes.io/facebook-cover-photo-size/)
