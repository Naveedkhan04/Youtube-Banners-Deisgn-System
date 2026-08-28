/**
 * Resolution-only normalization for a complete GPT Image 2 raster.
 *
 * Full mode is deliberately strict: the model supplies every visible design
 * pixel. Local processing may only rotate according to metadata, resample and
 * encode. Do not add sharpening, denoise, text or compositing here. The
 * lossless 3840x2160 PNG is the canonical normalization stage before the
 * platform delivery crop/downscale.
 */

import sharp from 'sharp';
import { GENERATION_FRAME, type PlatformSpec } from '../core/platforms.js';

/** Lossless 4K normalization master. This changes resolution only. */
export async function normalizeFullRasterTo4k(image: Buffer): Promise<Buffer> {
  return sharp(image)
    .rotate()
    .resize(GENERATION_FRAME.width, GENERATION_FRAME.height, {
      fit: 'cover',
      position: 'centre',
      kernel: sharp.kernel.lanczos3,
    })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}

export async function deliverFullRasterCanvas(
  image: Buffer,
  spec: PlatformSpec
): Promise<Buffer> {
  const normalized4k = await normalizeFullRasterTo4k(image);

  return sharp(normalized4k)
    .resize(spec.canvas.width, spec.canvas.height, {
      fit: 'cover',
      position: 'centre',
      kernel: sharp.kernel.lanczos3,
    })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}
