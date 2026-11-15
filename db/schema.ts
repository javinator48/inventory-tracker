import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { BuyCheck, ItemProposal } from "@/lib/types";

// "considering" is the wishlist: things the user may buy, which don't count as owned.
// "let_go" is for things the user donated, gave away or discarded; like sold items, they don't count as owned.
export const ITEM_STATUSES = ["owned", "for_sale", "sold", "considering", "let_go"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Whether an owned item sparks joy (KonMari). */
export const JOY_LEVELS = ["sparks", "neutral", "no"] as const;
export type JoyLevel = (typeof JOY_LEVELS)[number];

export const items = sqliteTable("items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  brand: text("brand"),
  model: text("model"),
  category: text("category"),
  /** A narrower type within the category, e.g. "Watches" or "Fountain pens" under Collectibles. */
  subcategory: text("subcategory"),
  description: text("description"),
  upc: text("upc"),
  condition: text("condition"),
  quantity: integer("quantity").notNull().default(1),
  location: text("location"),
  notes: text("notes"),
  status: text("status", { enum: ITEM_STATUSES }).notNull().default("owned"),
  joy: text("joy", { enum: JOY_LEVELS }),
  /** Wishlist items: end of the cooling-off period (YYYY-MM-DD). */
  considerUntil: text("consider_until"),
  /** Wishlist items: the last "before you buy" check. */
  buyCheck: text("buy_check", { mode: "json" }).$type<BuyCheck>(),

  purchasePrice: real("purchase_price"),
  purchaseDate: text("purchase_date"),
  msrp: real("msrp"),
  estimatedValue: real("estimated_value"),
  valueUpdatedAt: text("value_updated_at"),

  askingPrice: real("asking_price"),
  listedAt: text("listed_at"),

  soldPrice: real("sold_price"),
  soldDate: text("sold_date"),
  soldPlatform: text("sold_platform"),

  /** Let-go items: when, and how (e.g. "Donated", "Gave to Sam"). */
  letGoDate: text("let_go_date"),
  letGoMethod: text("let_go_method"),

  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

export const itemImages = sqliteTable("item_images", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: integer("item_id")
    .notNull()
    .references(() => items.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  source: text("source", { enum: ["camera", "upload", "web", "barcode"] }).notNull(),
  isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

/**
 * What a journal entry is about. The joy journal uses joy/love/dislike; the letting-go log
 * uses reason (why it went), gratitude (thanking it, as KonMari suggests) and lesson (what it
 * taught the user about buying). Both live in the same table.
 */
export const JOY_JOURNAL_KINDS = ["joy", "love", "dislike"] as const;
export const LET_GO_JOURNAL_KINDS = ["reason", "gratitude", "lesson"] as const;
export const JOURNAL_KINDS = [...JOY_JOURNAL_KINDS, ...LET_GO_JOURNAL_KINDS] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/** Joy journal and letting-go log: dated notes about an item. */
export const journalEntries = sqliteTable(
  "journal_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    /** The day the entry is about (YYYY-MM-DD); defaults to the day it was written. */
    entryDate: text("entry_date").notNull(),
    kind: text("kind", { enum: JOURNAL_KINDS }).notNull().default("joy"),
    text: text("text").notNull(),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("journal_entries_item_date_idx").on(t.itemId, t.entryDate)],
);

/** Where a listing is posted. Only eBay can be posted automatically; the others are posted by hand. */
export const LISTING_PLATFORMS = ["ebay", "facebook", "depop"] as const;
export type ListingPlatform = (typeof LISTING_PLATFORMS)[number];

export const LISTING_STATUSES = ["draft", "listed", "ended", "sold"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

/** Platform-specific extras of a listing. */
export type ListingDetails = {
  /** eBay item specifics the user or Claude filled in, e.g. { Brand: "Casio" }. */
  aspects?: Record<string, string>;
  /** eBay: one sentence on condition and flaws, and words to find the category with. */
  conditionNote?: string;
  categoryQuery?: string;
  /** eBay: units sold through the listing, last time it was checked. */
  soldQuantity?: number;
  /** Claude's pricing research when the drafts were written. */
  priceAdvice?: { low: number | null; high: number | null; reasoning: string; sources: { title: string; url: string }[] };
};

/** A for-sale listing of an item on one marketplace, from draft to sold. */
export const listings = sqliteTable(
  "listings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: LISTING_PLATFORMS }).notNull(),
    status: text("status", { enum: LISTING_STATUSES }).notNull().default("draft"),
    title: text("title").notNull(),
    description: text("description").notNull(),
    /** Per unit, USD. */
    price: real("price"),
    /** As the platform words it, e.g. "Used - Like New" (Facebook) or "USED_EXCELLENT" (eBay). */
    condition: text("condition"),
    category: text("category"),
    details: text("details", { mode: "json" }).$type<ListingDetails>(),
    /** The live listing's page. */
    url: text("url"),
    /** eBay: listing id, offer id and SKU. */
    externalId: text("external_id"),
    offerId: text("offer_id"),
    sku: text("sku"),
    listedAt: text("listed_at"),
    endedAt: text("ended_at"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("listings_item_idx").on(t.itemId)],
);

export const chatMessages = sqliteTable("chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  // Plain text for display; the assistant's tool calls aren't persisted.
  content: text("content").notNull(),
  /** Edit cards the assistant showed with this reply, so they survive a reload. */
  proposals: text("proposals", { mode: "json" }).$type<ItemProposal[]>(),
  /** Storage keys: photos the user attached, or try-on images the assistant made. */
  images: text("images", { mode: "json" }).$type<string[]>(),
  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

/** App-wide key/value settings, e.g. the user's saved photo for try-ons. */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;
export type ItemImage = typeof itemImages.$inferSelect;
export type ItemWithImages = Item & { images: ItemImage[] };
export type JournalEntry = typeof journalEntries.$inferSelect;
export type Listing = typeof listings.$inferSelect;
