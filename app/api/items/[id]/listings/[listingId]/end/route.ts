import type { NextRequest } from "next/server";
import { failure, jsonError, parseId } from "@/lib/api";
import { endItemListing } from "@/lib/listings";

/** Ends a listing: on eBay through the API; for other platforms it records that the user took it down. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/listings/[listingId]/end">) {
  const params = await ctx.params;
  const id = parseId(params.id);
  const listingId = parseId(params.listingId);
  if (!id || !listingId) return jsonError("Listing not found", 404);
  try {
    const row = await endItemListing(id, listingId);
    return row ? Response.json(row) : jsonError("Listing not found", 404);
  } catch (err) {
    return failure(err, "ending listing");
  }
}
