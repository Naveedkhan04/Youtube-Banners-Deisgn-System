# WhatsApp Business cover — trained spec

Canonical numbers live in code: [`src/core/platforms.ts`](../src/core/platforms.ts)
(`PLATFORMS.whatsapp`). Print them any time with `npm.cmd run ybds -- platforms`.
This file explains where they come from and what QA must prove. If the two ever
disagree, the code is right and this file is stale.

## Where this cover actually appears

Worth stating plainly, because it changes what you should design: the WhatsApp
Business **app** profile shows a square profile photo in a circle and no cover.
The cover image is what the WhatsApp **Business Platform** profile, the business
directory listing and CRM integrations built on top of them (GoHighLevel and
similar) use. Design it as a brand banner, not as a chat header.

## Geometry

| | value |
| --- | --- |
| Delivery canvas | **1920 × 1080** (WhatsApp's 1211 × 681, same 16:9, higher res) |
| Aspect | 16 : 9 |
| Text-safe rectangle | **1536 × 756** at (192, 162) — centre 80% × 70% |
| Padded content box | **1456 × 676** at (232, 202) |
| QA crop `desktop` | 1920 × 1080 at (0, 0) |
| QA crop `mobile` | 1632 × 918 at (144, 81) — centre 85% |
| Business-logo keep-clear | 640 × 280 at (640, 800) |
| Export cap | 5 MB, JPEG q98 4:4:4 |

## Why these numbers

- **1920 × 1080, not 1211 × 681.** Same aspect, more pixels, still far under the
  5 MB ceiling, and it makes WhatsApp *downscale* rather than upscale. 1211 × 681
  remains the documented minimum.
- **Centre 80% × 70% safe zone** is declared policy, not measurement — WhatsApp
  publishes no safe area, crops the edges differently per surface, and some CRM
  surfaces render the cover at 1.875:1 instead of 16:9. At 1.875:1 the visible
  height is 1920 / 1.875 = 1024px, comfortably outside a 756-tall safe box, so
  one safe zone covers both aspects.
- **Heavy type weights.** WhatsApp compresses covers hard. Hairline strokes and
  small kanji dissolve; the one-ninth-of-safe-height floor (84px on this canvas)
  is a floor, not a target.

## Platform UI drawn on top

The 640 × 640 circular business logo overlaps the **lower centre** of the cover
in profile view. Reserved here as 640 × 280 at (640, 800), which deliberately
overlaps the bottom of the safe box — that overlap is real, and it is why the
copy lockup must sit above the lower third rather than being centred in the box.

## Generation

WhatsApp is 16:9, the same aspect the built-in image tool returns, so the whole
3840 × 2160 generation frame is delivered and nothing is cropped away. This is
the only non-YouTube platform here with no delivery-band crop; the work the
prompt does is the safe zone and the logo keep-clear, not the aspect.

## QA gate

`qa/<name>.mobile.jpg` (1632 × 918) decides pass or fail. It must show:

- every glyph complete, crisp and inside the frame;
- the entire head of any person, with visible margin;
- the whole hero product silhouette, top to base;
- the lower-centre logo zone quiet and free of copy and of the hero face;
- strong luminance separation on every line — assume the compressor will eat
  15% of the edge contrast you can see locally.

## Sources

- [WhatsApp Help Centre](https://faq.whatsapp.com/)
- [WhatsApp Business cover photo size guide — Aiarty](https://www.aiarty.com/knowledge-base/whatsapp-business-cover-photo-size.htm)
- [Optimal WhatsApp Business cover photo size — my-coco.ai](https://my-coco.ai/whatsapp-business-cover-photo-size/)
