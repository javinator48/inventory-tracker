import type { NextRequest } from "next/server";
import { failure, jsonError, parseId, validationError } from "@/lib/api";
import { editListing, listingPatchSchema } from "@/lib/listings";

/** Edits a listing's text, price or specifics, or records that a hand-posted listing went up or came down. */
export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/items/[id]/listings/[listingId]">) {
  const params = await ctx.params;
  const id = parseId(params.id);
  const listingId = parseId(params.listingId);
  if (!id || !listingId) return jsonError("Listing not found", 404);
  const parsed = listingPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const row = await editListing(id, listingId, parsed.data);
    return row ? Response.json(row) : jsonError("Listing not found", 404);
  } catch (err) {
    return failure(err, "listing edit");
  }
}
