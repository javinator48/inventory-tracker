import "server-only";
import path from "node:path";
import sharp from "sharp";

// "Remove background only": cuts the product out of the user's own photo, pixel for pixel,
// and centers it on a plain backdrop. Unlike the Gemini studio photo, nothing is redrawn.
// Runs locally with BiRefNet-lite (MIT), downloaded from Hugging Face on first use.

const MODEL_ID = "onnx-community/BiRefNet_lite-ONNX";
const MODEL_CACHE_DIR = path.resolve(/*turbopackIgnore: true*/ process.env.MODEL_CACHE_DIR ?? "./.cache/models");
const MAX_SIDE = 2000;

export const CUTOUT_BACKDROPS = { white: "#ffffff", grey: "#efefed" } as const;
export type CutoutBackdrop = keyof typeof CUTOUT_BACKDROPS;

export class NoProductFoundError extends Error {
  constructor() {
    super("Couldn't find a product to cut out in this photo. Try one where the item fills more of the frame.");
  }
}

type Segmenter = (rgb: Buffer, width: number, height: number) => Promise<Uint8Array>;

let segmenter: Promise<Segmenter> | undefined;

/** Loads the model once per server process; later calls reuse it. */
function getSegmenter() {
  segmenter ??= (async () => {
    const { AutoModel, AutoProcessor, RawImage, env } = await import("@huggingface/transformers");
    env.cacheDir = MODEL_CACHE_DIR;
    const [model, processor] = await Promise.all([
      AutoModel.from_pretrained(MODEL_ID, { dtype: "fp32" }),
      AutoProcessor.from_pretrained(MODEL_ID),
    ]);
    return async (rgb: Buffer, width: number, height: number) => {
      const { pixel_values } = await processor(new RawImage(new Uint8ClampedArray(rgb), width, height, 3));
      const { output_image } = await model({ input_image: pixel_values });
      const mask = await RawImage.fromTensor(output_image[0].sigmoid().mul(255).to("uint8")).resize(width, height);
      return Uint8Array.from(mask.data);
    };
  })();
  // A failed load (e.g. no network for the first download) shouldn't stick forever.
  segmenter.catch(() => (segmenter = undefined));
  return segmenter;
}

/**
 * Keeps the main object: the largest region, plus any other sizeable region that doesn't
 * run off the edge of the photo (a pair of shoes stays together; a cable or a table edge goes).
 */
function keepMainObject(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const labels = new Int32Array(width * height);
  const regions: { size: number; touchesEdge: boolean }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < alpha.length; start++) {
    if (alpha[start] < 128 || labels[start]) continue;
    const region = { size: 0, touchesEdge: false };
    regions.push(region);
    const label = regions.length;
    labels[start] = label;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      region.size++;
      const x = i % width;
      const y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) region.touchesEdge = true;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
        if (n >= 0 && !labels[n] && alpha[n] >= 128) {
          labels[n] = label;
          stack.push(n);
        }
      }
    }
  }
  if (!regions.length) throw new NoProductFoundError();
  const largest = Math.max(...regions.map((r) => r.size));
  const keep = regions.map((r) => r.size === largest || (r.size >= largest * 0.15 && !r.touchesEdge));
  const kept = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) if (labels[i] && keep[labels[i] - 1]) kept[i] = 255;
  return kept;
}

export async function cutOutProduct(
  image: { data: Buffer },
  backdrop: CutoutBackdrop,
): Promise<{ data: Buffer; contentType: string }> {
  // Apply the EXIF rotation first so the model and the output see the photo upright.
  const { data: rgb, info } = await sharp(image.data)
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (info.channels !== 3) throw new Error(`Unexpected photo format (${info.channels} channels)`);

  const segment = await getSegmenter();
  const alpha = await segment(rgb, width, height);

  // Drop stray regions, keeping the soft (anti-aliased) edge just around the kept ones.
  const kept = keepMainObject(alpha, width, height);
  const near = await sharp(Buffer.from(kept), { raw: { width, height, channels: 1 } })
    .blur(4)
    .extractChannel(0)
    .raw()
    .toBuffer();
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    // Firm up the soft edge so faint traces of the old background don't show as a halo.
    const a = near[i] > 0 ? Math.max(0, Math.min(255, Math.round(((alpha[i] - 128) * 255) / 112))) : 0;
    rgba[i * 4] = rgb[i * 3];
    rgba[i * 4 + 1] = rgb[i * 3 + 1];
    rgba[i * 4 + 2] = rgb[i * 3 + 2];
    rgba[i * 4 + 3] = a;
    if (a > 16) {
      const x = i % width;
      const y = (i - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) throw new NoProductFoundError();

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const product = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .png()
    .toBuffer();

  // Square canvas with ~10% margin on each side, product centered.
  const side = Math.round(Math.max(cropW, cropH) / 0.8);
  const left = Math.round((side - cropW) / 2);
  const top = Math.round((side - cropH) / 2);

  // A soft drop shadow made from the product's own silhouette.
  const blur = Math.max(4, Math.round(side * 0.015));
  const shadow = await sharp(product)
    .extractChannel("alpha")
    .linear(0.16, 0)
    .extend({ top: blur * 3, bottom: blur * 3, left: blur * 3, right: blur * 3, background: "#000000" })
    .blur(blur)
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const shadowLayer = await sharp({
    create: { width: shadow.info.width, height: shadow.info.height, channels: 3, background: "#000000" },
  })
    .joinChannel(shadow.data, { raw: { width: shadow.info.width, height: shadow.info.height, channels: 1 } })
    .png()
    .toBuffer();

  const composed = await sharp({ create: { width: side, height: side, channels: 3, background: CUTOUT_BACKDROPS[backdrop] } })
    .composite([
      { input: shadowLayer, left: left - blur * 3, top: top - blur * 3 + Math.round(side * 0.025) },
      { input: product, left, top },
    ])
    .png()
    .toBuffer();
  // Resize in a separate pass: sharp would otherwise resize the canvas before compositing.
  const data = await sharp(composed)
    .resize(Math.min(side, MAX_SIDE))
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();
  return { data, contentType: "image/jpeg" };
}
