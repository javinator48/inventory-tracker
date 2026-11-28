import "server-only";
import type { BetaContentBlockParam, BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { ItemWithImages, ListingDetails, ListingPlatform } from "@/db/schema";
import type { CategoryAspect, CategorySuggestion, ConditionOption } from "@/lib/ebay";
import { readImage } from "@/lib/storage";
import { AiNotConfiguredError, aiConfigured, FALLBACK_PARAMS, getClient, MODEL } from "./client";
import { researchAndRecord } from "./identify";

export const FACEBOOK_CONDITIONS = ["New", "Used - Like New", "Used - Good", "Used - Fair"] as const;
export const DEPOP_CONDITIONS = ["Brand new", "Like new", "Used - Excellent", "Used - Good", "Used - Fair"] as const;

const VIEWABLE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Up to `max` of the item's photos, cover first, for Claude to look at. */
export async function photoBlocks(item: ItemWithImages, max = 4): Promise<BetaContentBlockParam[]> {
  const blocks: BetaContentBlockParam[] = [];
  for (const img of item.images.slice(0, max)) {
    const { data, contentType } = await readImage(img.path).catch(() => ({ data: Buffer.alloc(0), contentType: "" }));
    if (!VIEWABLE.has(contentType) || data.length === 0 || data.length > 3_700_000) continue;
    blocks.push({ type: "image", source: { type: "base64", media_type: contentType as "image/jpeg", data: data.toString("base64") } });
  }
  return blocks;
}

const sources = {
  type: "array",
  items: {
    type: "object",
    properties: { title: { type: "string" }, url: { type: "string" } },
    required: ["title", "url"],
    additionalProperties: false,
  },
} as const;

const platformDraft = (extra: Record<string, unknown>, required: string[]) =>
  ({
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      price: { type: "number", description: "Asking price per unit in USD for this platform" },
      ...extra,
    },
    required: ["title", "description", "price", ...required],
    additionalProperties: false,
  }) as const;

const RECORD_TOOL: BetaTool = {
  name: "record_listings",
  description: "Record the listings, one per marketplace. Call exactly once.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      priceLow: { type: ["number", "null"], description: "Low end of recent sold prices for this exact item and condition, USD" },
      priceHigh: { type: ["number", "null"], description: "High end of recent sold prices, USD" },
      priceReasoning: { type: "string", description: "1-2 sentences: what similar ones actually sold for and why you priced as you did" },
      sources: { ...sources, description: "Sold listings or price guides you used" },
      ebay: platformDraft(
        {
          title: { type: "string", description: "Max 80 characters. Brand, model, key specs, size/colour; no ALL CAPS, no emoji, no words like 'L@@K'" },
          description: { type: "string", description: "Plain text, short paragraphs: what it is, condition (honest, specific flaws), what's included, key specs" },
          categoryQuery: { type: "string", description: "A few words describing the eBay category, e.g. \"men's wristwatch\"" },
          conditionNote: { type: "string", description: "One sentence on the condition and any flaws" },
        },
        ["categoryQuery", "conditionNote"],
      ),
      facebook: platformDraft(
        {
          title: { type: "string", description: "Short and searchable, e.g. \"Casio G-Shock GA-2100 – Black, like new\"" },
          description: { type: "string", description: "Friendly and brief: what it is, condition, what's included, pickup/shipping note left generic" },
          condition: { type: "string", enum: [...FACEBOOK_CONDITIONS] },
          category: { type: "string", description: "Facebook Marketplace category, e.g. \"Jewelry & Watches\", \"Electronics\"" },
        },
        ["condition", "category"],
      ),
      depop: platformDraft(
        {
          description: {
            type: "string",
            description:
              "Depop style: first line is what it is (brand, item, size, colour), then condition and details, then up to 5 relevant #hashtags on the last line. Casual, no emoji spam",
          },
          condition: { type: "string", enum: [...DEPOP_CONDITIONS] },
          category: { type: "string", description: "Depop category, e.g. \"Men > Tops > T-shirts\" or \"Accessories > Watches\"" },
        },
        ["condition", "category"],
      ),
    },
    required: ["priceLow", "priceHigh", "priceReasoning", "sources", "ebay", "facebook", "depop"],
    additionalProperties: false,
  },
};

const draftSchema = z.object({ title: z.string(), description: z.string(), price: z.number() });
const recordSchema = z.object({
  priceLow: z.number().nullable(),
  priceHigh: z.number().nullable(),
  priceReasoning: z.string(),
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
  ebay: draftSchema.extend({ categoryQuery: z.string(), conditionNote: z.string() }),
  facebook: draftSchema.extend({ condition: z.string(), category: z.string() }),
  depop: draftSchema.extend({ condition: z.string(), category: z.string() }),
});

const SYSTEM = `You write resale listings for someone selling their own things. For one item you write a listing for eBay, Facebook Marketplace and Depop, each in that platform's style, and price it to sell.

How to work:
1. Identify the exact item from the details and photos. Look at the photos for condition: wear, scratches, box and accessories. Never claim something you can't see or weren't told (e.g. don't say "box included" unless shown or stated). If the photos show a flaw, mention it plainly; honest listings sell better and avoid returns.
2. Research what this item has actually SOLD for recently in similar condition (eBay sold listings, price guides) with web_search. Asking prices of active listings are a weaker signal.
3. Price each platform: eBay buyers pay shipping and the seller pays ~13% fees, so price around the middle of recent sold prices. Facebook Marketplace is local and buyers haggle: price a little above what they'd accept. Depop buyers are younger and fashion-focused; price like eBay for clothing and accessories. Round to sensible numbers ($45, not $44.37). If the user gave an asking price, use it as the eBay price unless it's clearly off, and say so in priceReasoning.
4. Write titles buyers search for: brand, model/reference, key spec, size, colour. Descriptions: specific and scannable, no hype, no made-up facts, no contact details, no "DM me".

When you're done, call record_listings once.`;

export type ListingDraft = {
  platform: ListingPlatform;
  title: string;
  description: string;
  price: number;
  condition: string | null;
  category: string | null;
  details: ListingDetails;
};

const money = (n: number | null) => (n != null && n > 0 ? Math.round(n * 100) / 100 : null);

/** Researches prices and writes an eBay, Facebook Marketplace and Depop listing for an item. */
export async function draftListings(item: ItemWithImages): Promise<ListingDraft[]> {
  const facts = {
    name: item.name,
    brand: item.brand,
    model: item.model,
    category: [item.category, item.subcategory].filter(Boolean).join(" > ") || null,
    description: item.description,
    condition: item.condition,
    notes: item.notes,
    quantity: item.quantity,
    upc: item.upc,
    paid: item.purchasePrice,
    msrp: item.msrp,
    estimatedValue: item.estimatedValue,
    askingPrice: item.askingPrice,
  };
  const raw = await researchAndRecord(
    [
      ...(await photoBlocks(item)),
      {
        type: "text",
        text: `The item they're selling${item.quantity > 1 ? ` (price per unit; they have ${item.quantity})` : ""}:
${JSON.stringify(Object.fromEntries(Object.entries(facts).filter(([, v]) => v != null && v !== "")))}`,
      },
    ],
    RECORD_TOOL,
    SYSTEM,
  );
  const r = recordSchema.parse(raw);
  const priceAdvice = { low: money(r.priceLow), high: money(r.priceHigh), reasoning: r.priceReasoning, sources: r.sources.slice(0, 5) };
  return [
    {
      platform: "ebay",
      title: r.ebay.title.slice(0, 80),
      description: r.ebay.description,
      price: money(r.ebay.price) ?? 0,
      condition: null,
      category: null,
      details: { priceAdvice, categoryQuery: r.ebay.categoryQuery, conditionNote: r.ebay.conditionNote },
    },
    {
      platform: "facebook",
      title: r.facebook.title.slice(0, 100),
      description: r.facebook.description,
      price: money(r.facebook.price) ?? 0,
      condition: r.facebook.condition,
      category: r.facebook.category,
      details: { priceAdvice },
    },
    {
      platform: "depop",
      title: r.depop.title.slice(0, 100),
      description: r.depop.description,
      price: money(r.depop.price) ?? 0,
      condition: r.depop.condition,
      category: r.depop.category,
      details: { priceAdvice },
    },
  ];
}

/** One forced tool call without web search, for quick structured choices. */
async function choose(prompt: BetaContentBlockParam[], tool: BetaTool): Promise<unknown> {
  if (!aiConfigured()) throw new AiNotConfiguredError();
  const response = await getClient().beta.messages.create({
    ...FALLBACK_PARAMS,
    betas: [...FALLBACK_PARAMS.betas],
    model: MODEL,
    max_tokens: 4000,
    tools: [tool],
    tool_choice: { type: "tool", name: tool.name },
    messages: [{ role: "user", content: prompt }],
  });
  const call = response.content.find((b) => b.type === "tool_use");
  if (!call || call.type !== "tool_use") throw new Error("Claude didn't fill in the eBay details");
  return call.input;
}

/** Picks the best eBay category for the listing from eBay's suggestions. */
export async function pickEbayCategory(listing: { title: string; description: string }, suggestions: CategorySuggestion[]) {
  if (suggestions.length <= 1) return suggestions[0] ?? null;
  const raw = await choose(
    [
      {
        type: "text",
        text: `Which eBay category fits this listing best?\n\nTitle: ${listing.title}\n${listing.description.slice(0, 800)}\n\nCategories:\n${suggestions
          .map((s) => `${s.id}: ${s.path}`)
          .join("\n")}`,
      },
    ],
    {
      name: "pick_category",
      description: "Pick the category id.",
      strict: true,
      input_schema: {
        type: "object",
        properties: { categoryId: { type: "string", enum: suggestions.map((s) => s.id) } },
        required: ["categoryId"],
        additionalProperties: false,
      },
    },
  );
  const id = z.object({ categoryId: z.string() }).parse(raw).categoryId;
  return suggestions.find((s) => s.id === id) ?? suggestions[0];
}

/** Fills the category's item specifics and picks its condition from the item, listing and photos. */
export async function fillEbaySpecifics(
  item: ItemWithImages,
  listing: { title: string; description: string; conditionNote: string | null },
  aspects: CategoryAspect[],
  conditions: ConditionOption[],
  current: Record<string, string>,
): Promise<{ condition: string; aspects: Record<string, string[]> }> {
  const raw = await choose(
    [
      ...(await photoBlocks(item, 2)),
      {
        type: "text",
        text: `Fill in eBay item specifics for this listing. Use only facts from the item, listing or photos; leave an optional specific out (empty values) rather than guessing. For required ones, give your best accurate value (use "Unbranded" or "Does not apply" only if truly unknown). Where a specific lists allowed values, use one of them exactly.

Item: ${JSON.stringify({ name: item.name, brand: item.brand, model: item.model, upc: item.upc, condition: item.condition, description: item.description })}
Listing title: ${listing.title}
Listing: ${listing.description.slice(0, 1500)}
Condition note: ${listing.conditionNote ?? "—"}
Already set by the user (keep these): ${JSON.stringify(current)}

Specifics:
${aspects
  .map((a) => `- ${a.name}${a.required ? " (required)" : ""}${a.multiple ? " (several allowed)" : ""}${a.values.length ? `: ${a.selectionOnly ? "one of" : "e.g."} ${a.values.slice(0, 40).join(" | ")}` : ""}`)
  .join("\n")}

Conditions this category accepts: ${conditions.map((c) => `${c.enum} (${c.label})`).join(", ") || "any"}`,
      },
    ],
    {
      name: "record_specifics",
      description: "Record the item specifics and condition.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          condition: conditions.length
            ? { type: "string", enum: conditions.map((c) => c.enum) }
            : { type: "string", description: "e.g. USED_EXCELLENT, NEW" },
          aspects: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" }, values: { type: "array", items: { type: "string" } } },
              required: ["name", "values"],
              additionalProperties: false,
            },
          },
        },
        required: ["condition", "aspects"],
        additionalProperties: false,
      },
    },
  );
  const r = z
    .object({ condition: z.string(), aspects: z.array(z.object({ name: z.string(), values: z.array(z.string()) })) })
    .parse(raw);
  const known = new Map(aspects.map((a) => [a.name.toLowerCase(), a]));
  const out: Record<string, string[]> = {};
  for (const a of r.aspects) {
    const def = known.get(a.name.toLowerCase());
    const values = a.values.map((v) => v.trim()).filter(Boolean).slice(0, def?.multiple ? 10 : 1);
    if (def && values.length) out[def.name] = values.map((v) => v.slice(0, 65));
  }
  for (const [name, value] of Object.entries(current)) if (value.trim()) out[name] = [value.trim()];
  return { condition: r.condition, aspects: out };
}
