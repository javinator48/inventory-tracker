import type { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, parseId, validationError } from "@/lib/api";
import { enhanceProductPhoto, GeminiNotConfiguredError } from "@/lib/ai/gemini";
import { cutOutProduct, NoProductFoundError } from "@/lib/cutout";
import { addImage, getItem, setPrimaryImage } from "@/lib/items";
import { readImage, saveImage } from "@/lib/storage";

export const maxDuration = 180;

const inputSchema = z.discriminatedUnion("method", [
  // Removes the background from the real photo, pixel for pixel, on this server.
  z.object({ method: z.literal("cutout"), imageId: z.number().int(), backdrop: z.enum(["white", "grey"]).default("white") }),
  // Gemini redraws it as a studio shot; looks more polished, but small details can change.
  z.object({
    method: z.literal("studio"),
    imageId: z.number().int(),
    backdrop: z.enum(["white", "grey", "lifestyle"]).default("white"),
  }),
]);

/**
 * Makes a professional-looking copy of one of an item's photos with the background replaced.
 * The copy is added as a new photo and becomes the cover; the original is kept.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/items/[id]/images/enhance">) {
  const id = parseId((await ctx.params).id);
  const item = id ? await getItem(id) : null;
  if (!id || !item) return jsonError("Item not found", 404);

  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const input = parsed.data;
  const source = item.images.find((img) => img.id === input.imageId);
  if (!source) return jsonError("Photo not found", 404);

  try {
    const original = await readImage(source.path);
    const result =
      input.method === "cutout"
        ? await cutOutProduct(original, input.backdrop)
        : await enhanceProductPhoto({
            image: original,
            productName: [item.brand, item.name, item.model].filter(Boolean).join(" "),
            backdrop: input.backdrop,
          });
    const row = await addImage(id, await saveImage(result.data, result.contentType), "upload");
    await setPrimaryImage(id, row.id);
    return Response.json({ ...row, isPrimary: true }, { status: 201 });
  } catch (err) {
    console.error("photo enhance failed", err);
    const status = err instanceof GeminiNotConfiguredError ? 503 : err instanceof NoProductFoundError ? 422 : 502;
    return jsonError(err instanceof Error ? err.message : "Couldn't enhance the photo", status);
  }
}
