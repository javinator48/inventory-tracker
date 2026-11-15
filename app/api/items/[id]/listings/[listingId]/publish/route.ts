import type { NextRequest } from "next/server";
import { failure, jsonError, parseId } from "@/lib/api";
import { postToEbay } from "@/lib/listings";

export const maxDuration = 300;

/** Posts the eBay listing (or revises it if it's live). */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/listings/[listingId]/publish">) {
  const params = await ctx.params;
  const id = parseId(params.id);
  const listingId = parseId(params.listingId);
  if (!id || !listingId) return jsonError("Listing not found", 404);
  try {
    const result = await postToEbay(id, listingId);
    return result ? Response.json(result) : jsonError("Listing not found", 404);
  } catch (err) {
    return failure(err, "eBay post");
  }
}
