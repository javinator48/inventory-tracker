import type { NextRequest } from "next/server";
import { failure, jsonError, parseId } from "@/lib/api";
import { ebayConfigured, ebayConnection, getEbaySettings } from "@/lib/ebay";
import { getItem } from "@/lib/items";
import { refreshEbayListings, writeDrafts } from "@/lib/listings";

export const maxDuration = 300;

/** The item's listings (eBay ones refreshed for sales), plus whether eBay posting is ready. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/listings">) {
  const id = parseId((await ctx.params).id);
  if (!id || !(await getItem(id))) return jsonError("Item not found", 404);
  const [listings, connection, settings] = await Promise.all([refreshEbayListings(id), ebayConnection(), getEbaySettings()]);
  return Response.json({
    listings,
    ebay: { configured: ebayConfigured(), connected: Boolean(connection), ready: Boolean(connection && settings) },
  });
}

/** Has Claude research the price and write the eBay, Facebook Marketplace and Depop drafts. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/listings">) {
  const id = parseId((await ctx.params).id);
  if (!id) return jsonError("Item not found", 404);
  try {
    const listings = await writeDrafts(id);
    return listings ? Response.json({ listings }) : jsonError("Item not found", 404);
  } catch (err) {
    return failure(err, "listing drafts");
  }
}
