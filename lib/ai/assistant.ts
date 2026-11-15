import "server-only";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type {
  BetaMessageParam,
  BetaToolResultContentBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { ITEM_STATUSES, JOURNAL_KINDS, JOY_LEVELS } from "@/db/schema";
import { addJournalEntry, journalInputSchema, listJournal } from "@/lib/journal";
import { listListings } from "@/lib/listings";
import type { BuyCheck } from "@/lib/buy-check-schema";
import { findWorkingImages } from "@/lib/images";
import { addImage, createItem, getItem, getStats, itemInputSchema, itemPatchSchema, itemValue, listItems } from "@/lib/items";
import { copyImage, downloadImage, saveImage } from "@/lib/storage";
import type { ChatEvent, ItemProposal } from "@/lib/types";
import { checkPurchase, purchaseCandidateSchema } from "./buy-check";
import { AiNotConfiguredError, aiConfigured, FALLBACK_PARAMS, getClient, MODEL, WEB_SEARCH_TOOL } from "./client";
import { KONMARI_GUIDANCE } from "./konmari";
import { newPieceSchema, suggestOutfits, tryOnInputSchema, tryOnOutfit } from "./outfits";
import { describeMeasurements, fromDisplay, hasAnyMeasurement, LENGTH_UNITS, MEASUREMENT_FIELDS, measurementsSchema, FIT_PREFERENCES } from "@/lib/measurements";
import { getMeasurements, imageExists, setMeasurements, setMePhoto } from "@/lib/settings";
import { NoMeasurementsError, recommendSize, sizeInputSchema } from "./sizing";

const searchItems = betaZodTool({
  name: "search_items",
  description:
    "Search the inventory. All filters are optional; with none, returns every item. Returns id, name, brand, category, subcategory, status, condition, quantity, location, prices and estimated value.",
  inputSchema: z.object({
    query: z.string().optional().describe("Text matched against name, brand, model, category, subcategory, description, notes, location"),
    status: z.enum(ITEM_STATUSES).optional(),
    category: z.string().optional().describe("Exact category name, case-insensitive"),
    subcategory: z.string().optional().describe("Exact subcategory name, case-insensitive, e.g. Watches"),
  }),
  run: async (input) => {
    const rows = await listItems(input);
    return JSON.stringify(
      rows.map((i) => ({
        id: i.id,
        name: i.name,
        brand: i.brand,
        category: i.category,
        subcategory: i.subcategory,
        status: i.status,
        condition: i.condition,
        quantity: i.quantity,
        location: i.location,
        purchasePrice: i.purchasePrice,
        msrp: i.msrp,
        estimatedValue: i.estimatedValue,
        countedValue: itemValue(i),
        askingPrice: i.askingPrice,
        soldPrice: i.soldPrice,
        joy: i.joy,
        considerUntil: i.considerUntil,
        ...(i.status === "let_go" ? { letGoDate: i.letGoDate, letGoMethod: i.letGoMethod } : {}),
      })),
    );
  },
});

const getItemDetails = betaZodTool({
  name: "get_item",
  description: "Get every recorded field for one item by id, including description, notes, dates and sale details.",
  inputSchema: z.object({ id: z.number().int() }),
  run: async ({ id }) => {
    const item = await getItem(id);
    if (!item) return `No item with id ${id}`;
    const { images, ...fields } = item;
    const [journal, itemListings] = await Promise.all([listJournal(id), listListings(id)]);
    return JSON.stringify({
      ...fields,
      photoCount: images.length,
      journalEntries: journal.length,
      latestJournal: journal.slice(0, 5).map((e) => ({ date: e.entryDate, kind: e.kind, text: e.text })),
      listings: itemListings.map((l) => ({ platform: l.platform, status: l.status, price: l.price, url: l.url })),
    });
  },
});

const getInventoryStats = betaZodTool({
  name: "get_stats",
  description:
    "Get inventory totals: total estimated value, for-sale value, cost basis, unrealized gain, sold revenue, realized profit, value by category, and the top 10 items by value.",
  inputSchema: z.object({}),
  run: async () => JSON.stringify(await getStats()),
});

/**
 * Item fields as tool inputs. With `clearable`, optional fields also accept null so an
 * edit can blank them; name, quantity and status can't be cleared.
 */
function itemFields(clearable: boolean) {
  const opt = <T extends z.ZodType>(t: T) => (clearable ? t.nullable().optional() : t.optional());
  const money = () => opt(z.number().min(0));
  return {
    brand: opt(z.string()),
    model: opt(z.string()),
    category: opt(z.string()).describe("Reuse an existing category name when one fits"),
    subcategory: opt(z.string()).describe("Narrower type within the category, plural, e.g. Watches or Fountain pens. Reuse an existing one when it fits"),
    description: opt(z.string()),
    upc: opt(z.string()),
    condition: opt(z.string()).describe("e.g. New, Like new, Good, Fair, Poor"),
    quantity: z.number().int().min(1).optional(),
    location: opt(z.string()).describe("Where it is kept"),
    notes: opt(z.string()),
    status: z.enum(ITEM_STATUSES).optional().describe("\"considering\" = wishlist; \"let_go\" = donated, given away or discarded"),
    joy: opt(z.enum(JOY_LEVELS)).describe("Does it spark joy: sparks, neutral or no"),
    considerUntil: opt(z.string()).describe("Wishlist only: end of the cooling-off period, YYYY-MM-DD. Defaults to 7 days"),
    purchasePrice: money(),
    purchaseDate: opt(z.string()).describe("YYYY-MM-DD"),
    msrp: money(),
    estimatedValue: money().describe("Current resale value per unit, USD"),
    askingPrice: money(),
    soldPrice: money(),
    soldDate: opt(z.string()).describe("YYYY-MM-DD"),
    soldPlatform: opt(z.string()),
    letGoDate: opt(z.string()).describe("Let-go items: when, YYYY-MM-DD. Defaults to today"),
    letGoMethod: opt(z.string()).describe("Let-go items: how, e.g. Donated, Gave away, Recycled, Thrown out, or \"Gave to Sam\""),
  };
}

const validationMessage = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");

/** Per-reply state shared between tools. */
type TurnContext = { lastCheck: BuyCheck | null };

/** Creates an item and tells the client so the list updates without a reload. */
function addItemTool(emit: (event: ChatEvent) => void, ctx: TurnContext) {
  return betaZodTool({
    name: "add_item",
    description:
      "Add a new item to the inventory. Only name is required. Fill in only fields the user gave you or that you verified (e.g. via web search); leave the rest out. Status defaults to owned. Returns the created item with its id. Call once per distinct item; use quantity for multiples of the same thing. For a wishlist item (status \"considering\"), put the price they'd pay in estimatedValue.",
    inputSchema: z.object({
      name: z.string().min(1).describe("Short product name, e.g. \"Citizen Navihawk A-T JY8030\""),
      ...itemFields(false),
    }),
    run: async (input) => {
      // A wishlist item keeps its purchase check: the one just run, or a fresh one (e.g. when
      // the check happened in an earlier message).
      let buyCheck: BuyCheck | null = null;
      if (input.status === "considering") {
        buyCheck =
          ctx.lastCheck ??
          (await checkPurchase(purchaseCandidateSchema.parse({ ...input, price: input.estimatedValue ?? null }))
            .then((r) => r.check)
            .catch(() => null));
      }
      const parsed = itemInputSchema.safeParse({ ...input, buyCheck });
      if (!parsed.success) return `Invalid item: ${validationMessage(parsed.error)}`;
      const row = await createItem(parsed.data);
      const item = await getItem(row.id);
      if (item) emit({ type: "item_saved", item });
      return JSON.stringify(row);
    },
  });
}

/**
 * Edits aren't applied by the model: the change is shown to the user as a card with
 * Apply / Dismiss, and the client saves it through the normal PATCH route.
 */
function proposeUpdateTool(emit: (event: ChatEvent) => void) {
  return betaZodTool({
    name: "propose_update",
    description:
      "Propose changes to an existing item. Nothing is saved: the user sees the changes as a confirmation card and taps Apply to save them. Include only the fields that should change; use null to clear a field. To mark something sold, set status \"sold\" plus soldPrice/soldDate/soldPlatform if known; to list it, status \"for_sale\" plus askingPrice.",
    inputSchema: z.object({
      itemId: z.number().int(),
      changes: z.object({ name: z.string().min(1).optional(), ...itemFields(true) }),
    }),
    run: async ({ itemId, changes }) => {
      const item = await getItem(itemId);
      if (!item) return `No item with id ${itemId}`;
      const parsed = itemPatchSchema.safeParse(changes);
      if (!parsed.success) return `Invalid changes: ${validationMessage(parsed.error)}`;

      const patch: Record<string, string | number | null> = {};
      const diff: ItemProposal["changes"] = [];
      for (const [key, value] of Object.entries(parsed.data)) {
        const field = key as keyof typeof parsed.data;
        if (value === undefined || field === "buyCheck") continue;
        const to = value as string | number | null;
        const from = (item[field] ?? null) as string | number | null;
        if (from === to) continue;
        patch[field] = to;
        diff.push({ field, from, to });
      }
      if (diff.length === 0) return "Those values are already saved; nothing to change.";

      emit({
        type: "proposal",
        proposal: { id: crypto.randomUUID(), itemId, itemName: item.name, changes: diff, patch },
      });
      return "Shown to the user as a confirmation card. Not saved yet: it saves when they tap Apply. Don't propose the same change again unless they ask.";
    },
  });
}

function checkPurchaseTool(ctx: TurnContext) {
  return betaZodTool({
    name: "check_purchase",
    description:
      "Before the user buys something: compare it with everything they own and get a KonMari-style verdict (go / wait / skip), the owned items it overlaps with, owned items that don't spark joy it could replace, and reflection questions. Pass as much as you know about the product.",
    inputSchema: z.object({
      name: z.string().min(1),
      brand: z.string().optional(),
      model: z.string().optional(),
      category: z.string().optional(),
      description: z.string().optional().describe("What it is and what it's for"),
      price: z.number().min(0).optional().describe("What they'd pay, USD"),
    }),
    run: async (input) => {
      const { check } = await checkPurchase(purchaseCandidateSchema.parse(input));
      ctx.lastCheck = check;
      return JSON.stringify(check);
    },
  });
}

const setMePhotoTool = betaZodTool({
  name: "set_me_photo",
  description:
    "Save a photo the user attached as their photo for try-ons. Only when they say it's a photo of themselves they want to use. Replaces any earlier one.",
  inputSchema: z.object({ imageKey: z.string().describe("Key from '(Photos attached: ...)'") }),
  run: async ({ imageKey }) => {
    if (!(await imageExists(imageKey))) return `No attached photo with key ${imageKey}`;
    await setMePhoto(imageKey);
    return "Saved as their try-on photo.";
  },
});

const suggestOutfitsTool = betaZodTool({
  name: "suggest_outfits",
  description:
    "Pair clothes the user is thinking of buying with clothes they own. Pieces are attached photos (by key) and/or names. Returns outfits (owned item ids + indexes into the new pieces), near-duplicates of things they own, and advice.",
  inputSchema: z.object({
    pieces: z
      .array(z.object({ imageKey: z.string().optional(), name: z.string().optional() }))
      .min(1)
      .max(4),
  }),
  run: async ({ pieces }) => {
    const parsed = z.array(newPieceSchema).safeParse(pieces);
    if (!parsed.success) return `Invalid pieces: ${validationMessage(parsed.error)}`;
    const { suggestion, items } = await suggestOutfits(parsed.data);
    const names = Object.fromEntries(items.map((i) => [i.id, i.name]));
    return JSON.stringify({ ...suggestion, ownedItemNames: names });
  },
});

function tryOnTool(emit: (event: ChatEvent) => void) {
  return betaZodTool({
    name: "try_on_outfit",
    description:
      "Create an image of the user wearing an outfit, from their saved photo (Google Gemini makes it; takes up to a minute). Use owned item ids and the new pieces (with their attached photo keys when available). The image is shown to the user automatically.",
    inputSchema: z.object({
      title: z.string().describe("Short description of the look"),
      ownedItemIds: z.array(z.number().int()).max(8),
      newItems: z
        .array(z.object({ imageKey: z.string().optional(), name: z.string().describe("Name and short description") }))
        .max(4),
    }),
    run: async (input) => {
      const parsed = tryOnInputSchema.safeParse(input);
      if (!parsed.success) return `Invalid outfit: ${validationMessage(parsed.error)}`;
      try {
        const key = await tryOnOutfit(parsed.data);
        emit({ type: "image", key });
        return "The try-on image is now shown to the user. Don't describe it in detail; you can't see it.";
      } catch (err) {
        return `Couldn't create the image: ${err instanceof Error ? err.message : "unknown error"}`;
      }
    },
  });
}

/** Image types the Claude API accepts, and its per-image size limit (base64 adds a third). */
const VIEWABLE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_VIEWABLE_BYTES = 3_700_000;

const findImages = betaZodTool({
  name: "find_images",
  description:
    "Find product photos to attach to an item. First use web_search to find pages about the exact product (retailer or manufacturer product pages work best), then pass those page URLs here, plus any direct image URLs you saw in results. Returns the images that actually load, numbered with their URLs, and shows them to you so you can pick the one that matches the item.",
  inputSchema: z.object({
    pageUrls: z.array(z.string()).max(5).describe("Product page URLs from web search results"),
    imageUrls: z.array(z.string()).max(8).optional().describe("Direct image-file URLs seen in results; never guess"),
  }),
  run: async ({ pageUrls, imageUrls }) => {
    const urls = await findWorkingImages(imageUrls ?? [], pageUrls, 4);
    const found = await Promise.all(
      urls.map(async (url) => {
        try {
          return { url, ...(await downloadImage(url)) };
        } catch {
          return null;
        }
      }),
    );
    const images = found.filter((f) => f != null);
    if (images.length === 0) return "No loadable images found on those pages. Try other product pages.";

    const content: BetaToolResultContentBlockParam[] = [];
    images.forEach((img, i) => {
      content.push({ type: "text", text: `Image ${i + 1}: ${img.url}` });
      if (VIEWABLE_TYPES.has(img.contentType) && img.data.length <= MAX_VIEWABLE_BYTES) {
        content.push({
          type: "image",
          source: {
            type: "base64",
            media_type: img.contentType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            data: img.data.toString("base64"),
          },
        });
      } else {
        content.push({ type: "text", text: "(too large or unsupported format to preview)" });
      }
    });
    return content;
  },
});

const getJournalTool = betaZodTool({
  name: "get_journal",
  description:
    "Read an item's journal, newest first. The joy journal: the user's dated notes about the joy it brings (kind \"joy\"), what they love about it (\"love\") and what they dislike (\"dislike\"). For items they let go of, the letting-go log: why they let it go (\"reason\"), their thank-you to it (\"gratitude\") and what it taught them about buying (\"lesson\").",
  inputSchema: z.object({ itemId: z.number().int() }),
  run: async ({ itemId }) => {
    const item = await getItem(itemId);
    if (!item) return `No item with id ${itemId}`;
    const entries = await listJournal(itemId);
    if (entries.length === 0) return `${item.name} has no journal entries yet.`;
    return JSON.stringify(entries.map((e) => ({ id: e.id, date: e.entryDate, kind: e.kind, text: e.text })));
  },
});

function addJournalTool(emit: (event: ChatEvent) => void) {
  return betaZodTool({
    name: "add_journal_entry",
    description:
      "Add an entry to an item's journal when the user tells you about the joy something brings them, or something they love or dislike about it (e.g. \"journal that I wore my Navihawk to the wedding and loved it\"), or, for something they let go of, why they let it go, a thank-you, or a lesson. Saved straight away. Write the note in their voice, close to their words.",
    inputSchema: z.object({
      itemId: z.number().int(),
      kind: z
        .enum(JOURNAL_KINDS)
        .describe(
          "joy: a moment it made them happy. love: something they love about it. dislike: something they don't like. For let-go items: reason: why they let it go. gratitude: thanking it for what it gave them. lesson: what it taught them about what to buy",
        ),
      text: z.string().min(1),
      date: z.string().optional().describe("YYYY-MM-DD, the day it's about, if not today (e.g. \"last Saturday\")"),
    }),
    run: async ({ itemId, kind, text, date }) => {
      if (!(await getItem(itemId))) return `No item with id ${itemId}`;
      const parsed = journalInputSchema.safeParse({ kind, text, entryDate: date });
      if (!parsed.success) return `Invalid entry: ${validationMessage(parsed.error)}`;
      const entry = await addJournalEntry(itemId, parsed.data);
      const item = await getItem(itemId);
      if (item) emit({ type: "item_saved", item });
      return `Saved to the journal for ${entry.entryDate}.`;
    },
  });
}

const getMeasurementsTool = betaZodTool({
  name: "get_measurements",
  description: "Read the user's saved body measurements (and usual sizes, fit preference). Returns 'none saved' if they haven't added any.",
  inputSchema: z.object({}),
  run: async () => {
    const m = await getMeasurements();
    return hasAnyMeasurement(m) ? describeMeasurements(m) : "None saved. They can add them under My sizes, or tell you.";
  },
});

const updateMeasurementsTool = betaZodTool({
  name: "update_measurements",
  description:
    "Save body measurements the user tells you (e.g. \"my waist is 32 in now\"). Only pass what they said; everything else is kept. Use null to remove a value. Give lengths and weight in `unit` (in → inches and pounds, cm → cm and kg).",
  inputSchema: z.object({
    unit: z.enum(LENGTH_UNITS).describe("Unit of the numbers you pass: in (inches, weight in lb) or cm (cm, weight in kg)"),
    ...Object.fromEntries(MEASUREMENT_FIELDS.map((f) => [f.key, z.number().positive().nullable().optional().describe(f.hint || f.label)])),
    shoeSize: z.string().nullable().optional().describe("As they say it, e.g. US 10.5"),
    usualSizes: z.string().nullable().optional().describe("Sizes that fit them well in specific brands"),
    fit: z.enum(FIT_PREFERENCES).nullable().optional(),
    notes: z.string().nullable().optional(),
  }),
  run: async (input) => {
    const current = (await getMeasurements()) ?? measurementsSchema.parse({});
    const next = { ...current };
    const values = input as Record<string, unknown>;
    for (const f of MEASUREMENT_FIELDS) {
      const v = values[f.key];
      if (v !== undefined) next[f.key] = fromDisplay(v as number | null, f.kind, input.unit);
    }
    for (const key of ["shoeSize", "usualSizes", "fit", "notes"] as const) {
      if (input[key] !== undefined) (next as Record<string, unknown>)[key] = input[key] || null;
    }
    const parsed = measurementsSchema.safeParse(next);
    if (!parsed.success) return `Invalid measurements: ${validationMessage(parsed.error)}`;
    await setMeasurements(parsed.data);
    return `Saved. Their measurements are now:\n${describeMeasurements(parsed.data)}`;
  },
});

const recommendSizeTool = betaZodTool({
  name: "recommend_size",
  description:
    "Pick the size of a garment or shoe that fits the user best: reads the seller's size chart (from the product link if given, otherwise the brand's chart via web search) and compares it with their saved measurements. Takes up to a minute. Returns the recommended size, an alternative, a measurement-by-measurement comparison and the chart's source.",
  inputSchema: sizeInputSchema,
  run: async (input) => {
    try {
      return JSON.stringify(await recommendSize(input));
    } catch (err) {
      if (err instanceof NoMeasurementsError) {
        return "They haven't saved any measurements. Ask for the ones that matter for this item (or point them to My sizes), save them with update_measurements, then try again.";
      }
      return `Couldn't check the size: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  },
});

function addItemImageTool(emit: (event: ChatEvent) => void) {
  return betaZodTool({
    name: "add_item_image",
    description:
      "Attach a photo to an item: either a photo the user attached in the chat (imageKey, from '(Photos attached: ...)') or an image URL returned by find_images (url). Pass exactly one. The user's own photo becomes the cover in place of a web stock photo; otherwise the first photo an item gets is its cover.",
    inputSchema: z.object({
      itemId: z.number().int(),
      imageKey: z.string().optional().describe("Key of a photo the user attached, from '(Photos attached: ...)'"),
      url: z.string().optional().describe("An image URL from find_images"),
    }),
    run: async ({ itemId, imageKey, url }) => {
      if (!(await getItem(itemId))) return `No item with id ${itemId}`;
      if (Boolean(imageKey) === Boolean(url)) return "Pass exactly one of imageKey or url.";
      let added;
      try {
        if (imageKey) {
          if (!(await imageExists(imageKey))) return `No attached photo with key ${imageKey}`;
          // A copy, so removing the photo from the item later doesn't break it in the chat history.
          added = await addImage(itemId, await copyImage(imageKey), "upload");
        } else {
          const { data, contentType } = await downloadImage(url!);
          added = await addImage(itemId, await saveImage(data, contentType), "web");
        }
      } catch (err) {
        return `Couldn't add that image: ${err instanceof Error ? err.message : "download failed"}`;
      }
      const item = await getItem(itemId);
      if (item) emit({ type: "item_saved", item });
      const cover = added.isPrimary
        ? "It's the cover photo."
        : "It isn't the cover; the item keeps its current cover (the user can change it with the star on the item's page).";
      return `Added. The item now has ${item?.images.length ?? 1} photo(s). ${cover}`;
    },
  });
}

async function systemPrompt() {
  const stats = await getStats();
  const today = new Date().toLocaleDateString("en-CA");
  return `You are the inventory assistant inside the user's personal inventory tracker app. Today is ${today}.
The user catalogues items they own (status "owned"), items they are trying to sell ("for_sale"), items they have sold ("sold"), things they have let go of by donating, giving away or discarding them ("let_go"), and a wishlist of things they're considering buying ("considering"). Wishlist and let-go items aren't owned and don't count in any totals. Owned items can have a joy rating: "sparks", "neutral" or "no".

How values work in the app: all prices (purchasePrice, msrp, estimatedValue, askingPrice, soldPrice) are per unit, and totals multiply by quantity. An item is counted at its estimatedValue, falling back to msrp, then purchasePrice. Money is USD. Selling only some units of an item is done from the item's "Mark sold" screen, which splits off a sold copy; you can't do that split yourself.

Use the inventory tools to look things up; don't guess about what the user owns. Use web search for current market prices, selling advice, or product facts. When you mention an item, use its name. Be concise; this is a chat panel on a phone. Use short markdown lists where they help.

You can add new items with add_item when the user asks you to (e.g. "add my Navihawk, paid $300, it's in the storage box"). Use what they tell you; don't invent prices or details. If they ask for a value estimate, look it up with web search first. Before adding, check search_items for an obvious duplicate and ask if you find one. After adding, confirm briefly what you saved.

Photos: the user can attach photos to their messages (you see them, and their keys are listed as "(Photos attached: ...)"). When they attach photos of their own item and ask you to add it, or ask you to add the photos to an item they already have, attach every photo they meant with add_item_image using imageKey, and don't search the web for another one. If it's unclear which item a photo belongs to, ask. Their own photo is better than a stock photo.
Otherwise, when you add an item without an attached photo, also try to give it a photo unless the user says not to. Also do this when they ask for a photo on an existing item and didn't attach one. Use web_search to find product pages for the exact model, call find_images with them, look at the results and attach the best clean product shot that matches (same model and colourway) with add_item_image using url. If none match, say so rather than attaching a wrong one. One good photo is enough unless they ask for more.

To change an existing item (fix a field, update an estimate, mark it for sale or sold), look it up and call propose_update. The user confirms it with an Apply button, so say "tap Apply to save" rather than claiming it's saved. Photos added with add_item_image don't need confirmation. You can't delete items; tell the user to do that from the item's page.

Mindful buying: the user wants everything they buy to be meaningful and to avoid buying things that duplicate what they already own. Whenever they mention wanting, eyeing or being about to buy something, call check_purchase first (identify the product with web search if needed), then answer from its result: the verdict, the items they already own that overlap (by name), and one or two of the reflection questions. Offer to add it to their wishlist with a cooling-off period (add_item with status "considering"; considerUntil defaults to a week, and the check is saved with it). If they bought it, add it as owned instead. You can also help them rate existing items' joy with propose_update, and suggest letting go of items that don't spark joy.

Selling: on an item's page, "Sell this" has Claude price it from recent sales and write listings for eBay, Facebook Marketplace and Depop. eBay posts straight from the app once the user connects their account; Facebook Marketplace and Depop don't allow apps to post, so the app gets the listing ready to paste. You can't post listings yourself: when the user wants to sell something, help them decide (value, joy, price) and point them to "Sell this" on its page. get_item shows where an item is listed.

Joy journal: each item has a journal of dated entries about the joy it brings and what the user loves or dislikes about it. When they share a moment or a feeling about something they own, offer to note it (or just do it if they ask) with add_journal_entry. When they're deciding whether to keep, sell or let go of something, or rating its joy, read its journal with get_journal and reflect back what they've written over time.

Letting go: when the user says they donated, gave away or threw out something, propose_update it to status "let_go" with letGoMethod (and letGoDate if not today), and save why with add_journal_entry kind "reason" (plus "gratitude" or "lesson" if they say so). For something listed for sale, point them to "Let it go" on its page instead, which also takes down the listings. Let-go items keep a letting-go log: when they're thinking of buying something like a thing they let go of, read its log and remind them why it went.

Sizes: the user can save their body measurements (My sizes). When they ask what size to get in a garment or shoe, or they're thinking of buying clothes or shoes (including during a purchase check), call recommend_size with the product (and its link if they gave one), then tell them the size, the alternative, and the one or two measurements that decided it. Don't pick sizes from memory; the tool reads the real size chart. If they tell you a measurement, save it with update_measurements. Never comment on their body; only talk about fit.

Outfits and try-ons: the user can attach photos to messages (you see them, and their keys are listed as "(Photos attached: ...)"). When they share clothes they're thinking of buying, or ask what to wear with something, call suggest_outfits with the photos' keys and/or names, then summarise the best 2-3 outfits by the names of the pieces, and mention any near-duplicates of what they own. Offer to show them wearing an outfit; when they want that, call try_on_outfit. It needs their saved photo: if they don't have one, ask them to attach a photo of themselves and confirm it's them, then call set_me_photo. Never comment on their body or appearance, only on the clothes.

${KONMARI_GUIDANCE}

Current snapshot: ${stats.counts.owned} owned, ${stats.counts.forSale} for sale, ${stats.counts.sold} sold, ${stats.counts.considering} on the wishlist, ${stats.counts.letGo} let go. Total estimated value of owned and for-sale items: $${stats.totalValue}.`;
}

const TOOL_STATUS: Record<string, string> = {
  add_item: "Adding to your inventory…",
  find_images: "Looking for photos…",
  add_item_image: "Adding the photo…",
  propose_update: "Preparing the change…",
  check_purchase: "Comparing with what you own…",
  suggest_outfits: "Going through your wardrobe…",
  try_on_outfit: "Dressing you up…",
  set_me_photo: "Saving your photo…",
  get_measurements: "Checking your sizes…",
  update_measurements: "Saving your measurements…",
  recommend_size: "Reading the size chart…",
  get_journal: "Reading the journal…",
  add_journal_entry: "Writing in the journal…",
};

/** Streams an assistant reply as ChatEvents. Returns the full reply text. */
export async function runAssistant(history: BetaMessageParam[], emit: (event: ChatEvent) => void): Promise<string> {
  if (!aiConfigured()) throw new AiNotConfiguredError();

  const ctx: TurnContext = { lastCheck: null };
  const runner = getClient().beta.messages.toolRunner({
    ...FALLBACK_PARAMS,
    betas: [...FALLBACK_PARAMS.betas],
    model: MODEL,
    max_tokens: 64000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system: await systemPrompt(),
    tools: [
      searchItems,
      getItemDetails,
      getInventoryStats,
      checkPurchaseTool(ctx),
      suggestOutfitsTool,
      tryOnTool(emit),
      setMePhotoTool,
      addItemTool(emit, ctx),
      proposeUpdateTool(emit),
      findImages,
      addItemImageTool(emit),
      getMeasurementsTool,
      updateMeasurementsTool,
      recommendSizeTool,
      getJournalTool,
      addJournalTool(emit),
      WEB_SEARCH_TOOL,
    ],
    messages: history,
    max_iterations: 12,
    stream: true,
  });

  let reply = "";
  let previousBlock: string | undefined;
  for await (const stream of runner) {
    for await (const event of stream) {
      if (event.type === "content_block_start") {
        const block = event.content_block;
        const afterNonText = previousBlock !== undefined && previousBlock !== "text";
        previousBlock = block.type;
        if (block.type === "server_tool_use") emit({ type: "status", status: "Searching the web…" });
        else if (block.type === "tool_use")
          emit({ type: "status", status: TOOL_STATUS[block.name] ?? "Checking your inventory…" });
        else if (block.type === "thinking") emit({ type: "status", status: "Thinking…" });
        else if (block.type === "text" && afterNonText && reply && !reply.endsWith("\n")) {
          // Break the paragraph after a tool call; consecutive text blocks (split by
          // citations) continue the same sentence.
          reply += "\n\n";
          emit({ type: "text", text: "\n\n" });
        }
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        reply += event.delta.text;
        emit({ type: "text", text: event.delta.text });
      }
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") {
      const note = "\n\n_Claude declined to answer this._";
      reply += note;
      emit({ type: "text", text: note });
      break;
    }
    // The runner doesn't resume paused server-tool turns on its own.
    if (message.stop_reason === "pause_turn") {
      runner.pushMessages({ role: "assistant", content: message.content });
    }
  }
  return reply;
}
