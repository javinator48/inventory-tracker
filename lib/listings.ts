import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { LISTING_PLATFORMS, LISTING_STATUSES, listings, type Listing, type ListingPlatform } from "@/db/schema";
import { draftListings, fillEbaySpecifics, pickEbayCategory } from "@/lib/ai/listing";
import { getDb } from "@/lib/db";
import {
  categoryAspects,
  categoryConditions,
  ebayConnection,
  EbayError,
  endListing,
  getOffer,
  publishListing,
  setQuantity,
  suggestCategories,
  uploadImage,
} from "@/lib/ebay";
import { getItem, updateItem } from "@/lib/items";
import { readImage } from "@/lib/storage";

const now = () => new Date().toISOString();

export const PLATFORM_LABEL: Record<ListingPlatform, string> = {
  ebay: "eBay",
  facebook: "Facebook Marketplace",
  depop: "Depop",
};

export const listingPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(10_000).optional(),
  price: z.coerce.number().min(0).max(1_000_000).nullable().optional(),
  condition: z.string().trim().max(100).nullable().optional(),
  category: z.string().trim().max(300).nullable().optional(),
  /** eBay item specifics, e.g. { Brand: "Casio" }. */
  aspects: z.record(z.string(), z.string().max(65)).optional(),
  /** Manual platforms: the user posted it (or took it down) themselves. */
  status: z.enum(LISTING_STATUSES).optional(),
  url: z.url().max(2000).nullable().optional().or(z.literal("").transform(() => null)),
});

export async function listListings(itemId: number) {
  const db = await getDb();
  return db.select().from(listings).where(eq(listings.itemId, itemId)).orderBy(asc(listings.id));
}

export async function getListing(itemId: number, listingId: number) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.itemId, itemId)));
  return row ?? null;
}

async function update(id: number, data: Partial<Listing>) {
  const db = await getDb();
  const [row] = await db
    .update(listings)
    .set({ ...data, updatedAt: now() })
    .where(eq(listings.id, id))
    .returning();
  return row;
}

/** Has Claude write (or rewrite) the drafts. Listings that are live keep their text; only drafts are replaced. */
export async function writeDrafts(itemId: number) {
  const item = await getItem(itemId);
  if (!item) return null;
  const drafts = await draftListings(item);
  const existing = await listListings(itemId);
  const db = await getDb();
  for (const d of drafts) {
    const current = existing.find((l) => l.platform === d.platform);
    const fields = {
      title: d.title,
      description: d.description,
      price: d.price,
      condition: d.condition,
      category: d.category,
      details: { ...current?.details, ...d.details },
    };
    if (!current) {
      await db.insert(listings).values({ itemId, platform: d.platform, ...fields, createdAt: now(), updatedAt: now() });
    } else if (current.status === "draft" || current.status === "ended") {
      await update(current.id, fields);
    } else {
      // Live or sold: keep what was posted, but refresh the price research.
      await update(current.id, { details: { ...current.details, priceAdvice: d.details.priceAdvice } });
    }
  }
  return listListings(itemId);
}

export async function editListing(itemId: number, listingId: number, patch: z.infer<typeof listingPatchSchema>) {
  const listing = await getListing(itemId, listingId);
  if (!listing) return null;
  const { aspects, status, ...fields } = patch;
  const data: Partial<Listing> = { ...fields };
  if (aspects) data.details = { ...listing.details, aspects };
  if (status && status !== listing.status) {
    if (listing.platform === "ebay" && (status === "listed" || listing.status === "listed")) {
      throw new EbayError("Use Post to eBay / End listing for eBay.", 400);
    }
    data.status = status;
    if (status === "listed") data.listedAt = now();
    if (status === "ended" || status === "sold") data.endedAt = now();
  }
  const row = await update(listing.id, data);
  if (status === "listed") await markForSale(itemId, row.price);
  return row;
}

/** Posting anywhere puts the item up for sale, with the listing's price as the asking price if there isn't one. */
async function markForSale(itemId: number, price: number | null) {
  const item = await getItem(itemId);
  if (!item || item.status === "sold") return;
  await updateItem(itemId, {
    ...(item.status !== "for_sale" ? { status: "for_sale" } : {}),
    ...(item.askingPrice == null && price != null ? { askingPrice: price } : {}),
  });
}

/** Posts (or revises) the item's eBay listing: uploads photos, picks the category, fills specifics, publishes. */
export async function postToEbay(itemId: number, listingId: number) {
  const item = await getItem(itemId);
  const listing = await getListing(itemId, listingId);
  if (!item || !listing || listing.platform !== "ebay") return null;
  if (item.images.length === 0) throw new EbayError("eBay needs at least one photo. Add one to the item first.", 400);
  if (!listing.price) throw new EbayError("Set a price first.", 400);

  const imageUrls: string[] = [];
  for (const img of item.images.slice(0, 12)) {
    const { data, contentType } = await readImage(img.path);
    imageUrls.push(await uploadImage(data, contentType));
  }

  // Keep the category from an earlier post so a revision doesn't move the listing.
  let categoryId = listing.category?.match(/^(\d+)\b/)?.[1] ?? null;
  let categoryLabel = listing.category;
  if (!categoryId) {
    const suggestions = await suggestCategories(listing.title);
    const picked = await pickEbayCategory(listing, suggestions);
    if (!picked) throw new EbayError("eBay couldn't suggest a category for this title. Try a more specific title.", 400);
    categoryId = picked.id;
    categoryLabel = `${picked.id} · ${picked.path}`;
  }
  const [aspects, conditions] = await Promise.all([categoryAspects(categoryId), categoryConditions(categoryId)]);
  const specifics = await fillEbaySpecifics(
    item,
    { title: listing.title, description: listing.description, conditionNote: listing.details?.conditionNote ?? null },
    aspects,
    conditions,
    listing.details?.aspects ?? {},
  );
  const missing = aspects.filter((a) => a.required && !specifics.aspects[a.name]).map((a) => a.name);
  if (missing.length) throw new EbayError(`eBay needs these item specifics: ${missing.join(", ")}. Add them under Item specifics.`, 400);

  const sku = listing.sku ?? `inv-${item.id}`;
  const result = await publishListing({
    sku,
    title: listing.title,
    description: listing.description,
    price: listing.price,
    quantity: item.quantity,
    categoryId,
    condition: specifics.condition,
    conditionNote: listing.details?.conditionNote ?? null,
    aspects: specifics.aspects,
    imageUrls,
    brand: item.brand,
    mpn: item.model,
    upc: item.upc,
  });

  const row = await update(listing.id, {
    status: "listed",
    sku,
    offerId: result.offerId,
    externalId: result.listingId,
    url: result.url,
    category: categoryLabel,
    condition: specifics.condition,
    details: { ...listing.details, aspects: Object.fromEntries(Object.entries(specifics.aspects).map(([k, v]) => [k, v.join(", ")])) },
    listedAt: listing.status === "listed" ? listing.listedAt : now(),
    endedAt: null,
  });
  await markForSale(itemId, row.price);
  return { listing: row, warnings: result.warnings };
}

/** Ends a listing: on eBay through the API; elsewhere it only records that the user took it down. */
export async function endItemListing(itemId: number, listingId: number) {
  const listing = await getListing(itemId, listingId);
  if (!listing) return null;
  if (listing.platform === "ebay" && listing.offerId) await endListing(listing.offerId);
  return update(listing.id, { status: "ended", endedAt: now() });
}

/** Checks live eBay listings for sales and listings that ended on eBay's side. Best effort. */
export async function refreshEbayListings(itemId: number) {
  const rows = await listListings(itemId);
  const live = rows.filter((l) => l.platform === "ebay" && l.status === "listed" && l.offerId);
  if (live.length === 0 || !(await ebayConnection())) return rows;
  for (const l of live) {
    try {
      const offer = await getOffer(l.offerId!);
      const soldQuantity = offer?.listing?.soldQuantity ?? 0;
      const ended = !offer || offer.status !== "PUBLISHED" || offer.listing?.listingStatus === "ENDED";
      if (soldQuantity !== (l.details?.soldQuantity ?? 0) || ended) {
        await update(l.id, {
          details: { ...l.details, soldQuantity },
          ...(ended ? { status: soldQuantity > 0 ? "sold" : "ended", endedAt: now() } : {}),
        });
      }
    } catch {
      // eBay unreachable or token expired: show what we have.
    }
  }
  return listListings(itemId);
}

export type SaleFollowUp = { ended: string[]; updated: string[]; reminders: string[] };

/**
 * After a sale: if everything sold, ends the eBay listing and reminds the user to take down the
 * listings they posted by hand; if some units are left, lowers the eBay quantity.
 */
export async function afterSale(itemId: number, remainingQuantity: number | null, soldPlatform: string | null): Promise<SaleFollowUp> {
  const out: SaleFollowUp = { ended: [], updated: [], reminders: [] };
  const live = (await listListings(itemId)).filter((l) => l.status === "listed");
  const soldOn = (p: ListingPlatform) => Boolean(soldPlatform && soldPlatform.toLowerCase().includes(p === "facebook" ? "facebook" : p));
  for (const l of live) {
    const label = PLATFORM_LABEL[l.platform];
    if (remainingQuantity == null) {
      if (l.platform === "ebay" && l.offerId) {
        try {
          // A listing that sold on eBay ends there by itself.
          if (!soldOn("ebay")) await endListing(l.offerId);
          await update(l.id, { status: soldOn("ebay") ? "sold" : "ended", endedAt: now() });
          if (!soldOn("ebay")) out.ended.push(label);
        } catch (err) {
          out.reminders.push(`End the eBay listing yourself (${err instanceof Error ? err.message : "eBay didn't respond"})`);
        }
      } else if (soldOn(l.platform)) {
        await update(l.id, { status: "sold", endedAt: now() });
      } else {
        out.reminders.push(`Take down your ${label} listing`);
      }
    } else if (l.platform === "ebay" && l.offerId && l.sku) {
      try {
        await setQuantity(l.sku, l.offerId, remainingQuantity);
        out.updated.push(label);
      } catch {
        out.reminders.push(`Set the eBay listing's quantity to ${remainingQuantity}`);
      }
    } else if (!soldOn(l.platform)) {
      out.reminders.push(`Update the quantity on your ${label} listing (${remainingQuantity} left)`);
    }
  }
  return out;
}

export { LISTING_PLATFORMS };
