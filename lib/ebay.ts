import "server-only";
import { z } from "zod";
import { DEMO } from "@/lib/demo-shared";
import { getSetting, setSetting } from "@/lib/settings";

// eBay's REST Sell APIs (Inventory, Account, Media, Taxonomy, Metadata), used to post listings.
// The user brings their own eBay developer keys (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, EBAY_RU_NAME
// in .env.local) and connects their seller account once with OAuth; tokens live in the settings table.

const MARKETPLACE = "EBAY_US";
/** The US category tree. */
const CATEGORY_TREE = "0";
export const EBAY_LOCATION_KEY = "inventory-tracker-home";

const SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
];

const sandbox = () => process.env.EBAY_ENVIRONMENT === "sandbox";

/** Hosts; EBAY_API_ORIGIN points every API call at one origin (for tests against a fake eBay). */
function hosts() {
  const override = process.env.EBAY_API_ORIGIN;
  if (override) return { api: override, apim: override, auth: override, web: "https://www.ebay.com" };
  return sandbox()
    ? {
        api: "https://api.sandbox.ebay.com",
        apim: "https://apim.sandbox.ebay.com",
        auth: "https://auth.sandbox.ebay.com",
        web: "https://sandbox.ebay.com",
      }
    : { api: "https://api.ebay.com", apim: "https://apim.ebay.com", auth: "https://auth.ebay.com", web: "https://www.ebay.com" };
}

export const listingUrl = (listingId: string) => `${hosts().web}/itm/${listingId}`;

function keys() {
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  const ruName = process.env.EBAY_RU_NAME;
  if (!ebayConfigured() || !clientId || !clientSecret || !ruName) throw new EbayError("eBay isn't set up: add EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RU_NAME to .env.local");
  return { clientId, clientSecret, ruName };
}

/** Never in the public demo, which must not post to anyone's eBay account. */
export const ebayConfigured = () =>
  !DEMO && Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET && process.env.EBAY_RU_NAME);

/** An eBay API failure, with eBay's own explanation when it gave one (safe to show). */
export class EbayError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

// ---- OAuth ------------------------------------------------------------------------------------

const AUTH_KEY = "ebay_auth";
const STATE_KEY = "ebay_oauth_state";

const authSchema = z.object({
  accessToken: z.string(),
  accessExpiresAt: z.number(),
  refreshToken: z.string(),
  refreshExpiresAt: z.number(),
  connectedAt: z.string(),
});
type Auth = z.infer<typeof authSchema>;

async function readJson<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
  const raw = await getSetting(key);
  if (!raw) return null;
  const parsed = schema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

/** The URL that asks the user to let this app list on their eBay account. */
export async function authorizeUrl(returnToItem: number | null) {
  const { clientId, ruName } = keys();
  const state = crypto.randomUUID();
  await setSetting(STATE_KEY, JSON.stringify({ state, expiresAt: Date.now() + 15 * 60_000, itemId: returnToItem }));
  const url = new URL("/oauth2/authorize", hosts().auth);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: ruName,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
  }).toString();
  return url.toString();
}

async function tokenRequest(body: Record<string, string>) {
  const { clientId, clientSecret } = keys();
  const res = await fetch(new URL("/identity/v1/oauth2/token", hosts().api), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !json?.access_token) {
    const reason = (json?.error_description ?? json?.error ?? `HTTP ${res.status}`) as string;
    throw new EbayError(`eBay sign-in failed: ${reason}`, res.status === 400 || res.status === 401 ? 401 : 502);
  }
  return json as { access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number };
}

/** Finishes the OAuth flow: checks `state` and swaps the code for tokens. Returns the item to go back to. */
export async function completeAuthorization(code: string, state: string): Promise<number | null> {
  const saved = await readJson(STATE_KEY, z.object({ state: z.string(), expiresAt: z.number(), itemId: z.number().nullable() }));
  await setSetting(STATE_KEY, null);
  if (!saved || saved.state !== state || saved.expiresAt < Date.now()) {
    throw new EbayError("That eBay sign-in link expired. Try connecting again.", 400);
  }
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: keys().ruName });
  if (!t.refresh_token) throw new EbayError("eBay didn't return a refresh token");
  const now = Date.now();
  const auth: Auth = {
    accessToken: t.access_token,
    accessExpiresAt: now + (t.expires_in - 120) * 1000,
    refreshToken: t.refresh_token,
    refreshExpiresAt: now + (t.refresh_token_expires_in ?? 47_304_000) * 1000,
    connectedAt: new Date(now).toISOString(),
  };
  await setSetting(AUTH_KEY, JSON.stringify(auth));
  return saved.itemId;
}

export async function disconnectEbay() {
  await setSetting(AUTH_KEY, null);
}

export async function ebayConnection() {
  const auth = await readJson(AUTH_KEY, authSchema);
  if (!auth || auth.refreshExpiresAt < Date.now()) return null;
  return { connectedAt: auth.connectedAt, expiresAt: new Date(auth.refreshExpiresAt).toISOString() };
}

/** A user access token, refreshed when it's about to expire. */
async function userToken() {
  const auth = await readJson(AUTH_KEY, authSchema);
  if (!auth || auth.refreshExpiresAt < Date.now()) throw new EbayError("Connect your eBay account first.", 409);
  if (auth.accessExpiresAt > Date.now()) return auth.accessToken;
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: auth.refreshToken, scope: SCOPES.join(" ") });
  const next = { ...auth, accessToken: t.access_token, accessExpiresAt: Date.now() + (t.expires_in - 120) * 1000 };
  await setSetting(AUTH_KEY, JSON.stringify(next));
  return next.accessToken;
}

// ---- Requests ---------------------------------------------------------------------------------

type EbayErrorBody = { errors?: { errorId?: number; message?: string; longMessage?: string; parameters?: { name: string; value: string }[] }[] };

function explain(body: EbayErrorBody | null, status: number) {
  const errors = body?.errors ?? [];
  if (errors.length === 0) return `eBay request failed (HTTP ${status})`;
  return errors
    .slice(0, 3)
    .map((e) => (e.longMessage || e.message || `error ${e.errorId}`).replace(/<[^>]+>/g, ""))
    .join(" ");
}

async function call<T>(
  method: string,
  path: string,
  opts: { body?: unknown; form?: FormData; host?: "api" | "apim"; query?: Record<string, string>; okStatuses?: number[] } = {},
): Promise<{ status: number; data: T; headers: Headers }> {
  const url = new URL(path, hosts()[opts.host ?? "api"]);
  if (opts.query) url.search = new URLSearchParams(opts.query).toString();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await userToken()}`,
    "Accept-Language": "en-US",
    "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE,
  };
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["Content-Language"] = "en-US";
  }
  const res = await fetch(url, {
    method,
    headers,
    body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok && !opts.okStatuses?.includes(res.status)) {
    throw new EbayError(explain(data as EbayErrorBody, res.status), res.status === 401 ? 401 : 502);
  }
  return { status: res.status, data: data as T, headers: res.headers };
}

// ---- Seller setup -----------------------------------------------------------------------------

const SETTINGS_KEY = "ebay_settings";

export const ebaySettingsSchema = z.object({
  /** Where items ship from; eBay needs it for every listing. */
  postalCode: z.string().trim().min(3).max(12),
  fulfillmentPolicyId: z.string().min(1),
  paymentPolicyId: z.string().min(1),
  returnPolicyId: z.string().min(1),
});
export type EbaySettings = z.infer<typeof ebaySettingsSchema>;

export const getEbaySettings = () => readJson(SETTINGS_KEY, ebaySettingsSchema);

export async function saveEbaySettings(s: EbaySettings) {
  await setSetting(SETTINGS_KEY, JSON.stringify(s));
  await ensureLocation(s.postalCode);
}

export type EbayPolicies = Record<"fulfillment" | "payment" | "return", { id: string; name: string; description: string | null }[]>;

/** The seller's business policies (shipping, payment, returns), which every listing must use. */
export async function listPolicies(): Promise<EbayPolicies> {
  const get = async (kind: "fulfillment" | "payment" | "return") => {
    const { data } = await call<Record<string, { name: string; description?: string; [k: string]: unknown }[]>>(
      "GET",
      `/sell/account/v1/${kind}_policy`,
      { query: { marketplace_id: MARKETPLACE } },
    );
    return (data[`${kind}Policies`] ?? []).map((p) => ({
      id: String(p[`${kind}PolicyId`]),
      name: p.name,
      description: p.description ?? null,
    }));
  };
  const [fulfillment, payment, ret] = await Promise.all([get("fulfillment"), get("payment"), get("return")]);
  return { fulfillment, payment, return: ret };
}

/** Creates (or updates) the ship-from location every offer points to. */
async function ensureLocation(postalCode: string) {
  const path = `/sell/inventory/v1/location/${EBAY_LOCATION_KEY}`;
  const existing = await call<{ location?: { address?: { postalCode?: string } } } | null>("GET", path, { okStatuses: [404] });
  if (existing.status === 404) {
    await call("POST", path, {
      body: {
        location: { address: { postalCode, country: "US" } },
        locationTypes: ["WAREHOUSE"],
        name: "Home",
        merchantLocationStatus: "ENABLED",
      },
    });
  } else if (existing.data?.location?.address?.postalCode !== postalCode) {
    await call("POST", `${path}/update_location_details`, {
      body: { location: { address: { postalCode, country: "US" } }, name: "Home" },
    });
  }
}

// ---- Listing ----------------------------------------------------------------------------------

/** Uploads a photo to eBay Picture Services and returns its eBay-hosted URL. */
export async function uploadImage(data: Buffer, contentType: string): Promise<string> {
  const form = new FormData();
  const ext = contentType.split("/")[1]?.replace("jpeg", "jpg") ?? "jpg";
  form.set("image", new Blob([new Uint8Array(data)], { type: contentType }), `photo.${ext}`);
  const { data: res } = await call<{ imageUrl?: string }>("POST", "/commerce/media/v1_beta/image/create_image_from_file", {
    form,
    host: "apim",
  });
  if (!res?.imageUrl) throw new EbayError("eBay didn't return a URL for an uploaded photo");
  return res.imageUrl;
}

export type CategorySuggestion = { id: string; name: string; path: string };

export async function suggestCategories(query: string): Promise<CategorySuggestion[]> {
  const { data } = await call<{
    categorySuggestions?: { category: { categoryId: string; categoryName: string }; categoryTreeNodeAncestors?: { categoryName: string }[] }[];
  }>("GET", `/commerce/taxonomy/v1/category_tree/${CATEGORY_TREE}/get_category_suggestions`, { query: { q: query.slice(0, 350) } });
  return (data?.categorySuggestions ?? []).slice(0, 6).map((s) => ({
    id: s.category.categoryId,
    name: s.category.categoryName,
    path: [...(s.categoryTreeNodeAncestors ?? []).map((a) => a.categoryName).reverse(), s.category.categoryName].join(" > "),
  }));
}

export type CategoryAspect = { name: string; required: boolean; selectionOnly: boolean; multiple: boolean; values: string[] };

/** Item specifics a category asks for: the required ones and the most useful optional ones. */
export async function categoryAspects(categoryId: string): Promise<CategoryAspect[]> {
  const { data } = await call<{
    aspects?: {
      localizedAspectName: string;
      aspectConstraint: { aspectRequired?: boolean; aspectMode?: string; itemToAspectCardinality?: string; aspectUsage?: string };
      aspectValues?: { localizedValue: string }[];
    }[];
  }>("GET", `/commerce/taxonomy/v1/category_tree/${CATEGORY_TREE}/get_item_aspects_for_category`, { query: { category_id: categoryId } });
  return (data?.aspects ?? [])
    .filter((a) => a.aspectConstraint.aspectRequired || a.aspectConstraint.aspectUsage === "RECOMMENDED")
    .slice(0, 25)
    .map((a) => ({
      name: a.localizedAspectName,
      required: Boolean(a.aspectConstraint.aspectRequired),
      selectionOnly: a.aspectConstraint.aspectMode === "SELECTION_ONLY",
      multiple: a.aspectConstraint.itemToAspectCardinality === "MULTI",
      values: (a.aspectValues ?? []).slice(0, 60).map((v) => v.localizedValue),
    }));
}

/** eBay condition IDs and the Inventory API's names for them. */
export const CONDITION_ENUM: Record<string, string> = {
  "1000": "NEW",
  "1500": "NEW_OTHER",
  "1750": "NEW_WITH_DEFECTS",
  "2000": "CERTIFIED_REFURBISHED",
  "2010": "EXCELLENT_REFURBISHED",
  "2020": "VERY_GOOD_REFURBISHED",
  "2030": "GOOD_REFURBISHED",
  "2500": "SELLER_REFURBISHED",
  "2750": "LIKE_NEW",
  "2990": "PRE_OWNED_EXCELLENT",
  "3000": "USED_EXCELLENT",
  "3010": "PRE_OWNED_FAIR",
  "4000": "USED_VERY_GOOD",
  "5000": "USED_GOOD",
  "6000": "USED_ACCEPTABLE",
  "7000": "FOR_PARTS_OR_NOT_WORKING",
};

export type ConditionOption = { enum: string; label: string };

/** The conditions a category accepts, e.g. [{ enum: "USED_EXCELLENT", label: "Used" }]. */
export async function categoryConditions(categoryId: string): Promise<ConditionOption[]> {
  const { data } = await call<{
    itemConditionPolicies?: { itemConditions?: { conditionId: string; conditionDescription: string }[] }[];
  }>("GET", `/sell/metadata/v1/marketplace/${MARKETPLACE}/get_item_condition_policies`, {
    query: { filter: `categoryIds:{${categoryId}}` },
  });
  return (data?.itemConditionPolicies?.[0]?.itemConditions ?? [])
    .filter((c) => CONDITION_ENUM[c.conditionId])
    .map((c) => ({ enum: CONDITION_ENUM[c.conditionId], label: c.conditionDescription }));
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Plain text to the simple HTML eBay shows as the description. */
const toHtml = (text: string) =>
  text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

export type EbayListingInput = {
  sku: string;
  title: string;
  description: string;
  price: number;
  quantity: number;
  categoryId: string;
  condition: string;
  conditionNote: string | null;
  aspects: Record<string, string[]>;
  imageUrls: string[];
  brand: string | null;
  mpn: string | null;
  upc: string | null;
};

type Offer = {
  offerId: string;
  sku: string;
  status: "PUBLISHED" | "UNPUBLISHED";
  availableQuantity?: number;
  listing?: { listingId?: string; listingStatus?: string; soldQuantity?: number };
};

/**
 * Creates or revises the eBay listing for a SKU: inventory item, then offer, then publish.
 * A live listing is revised in place; an ended one is published again as a new listing.
 */
export async function publishListing(input: EbayListingInput): Promise<{ offerId: string; listingId: string; url: string; warnings: string[] }> {
  const settings = await getEbaySettings();
  if (!settings) throw new EbayError("Finish eBay setup first: your ZIP code and shipping, payment and return policies.", 409);
  await ensureLocation(settings.postalCode);
  const sku = encodeURIComponent(input.sku);

  await call("PUT", `/sell/inventory/v1/inventory_item/${sku}`, {
    body: {
      availability: { shipToLocationAvailability: { quantity: input.quantity } },
      condition: input.condition,
      ...(input.conditionNote && !input.condition.startsWith("NEW") ? { conditionDescription: input.conditionNote.slice(0, 1000) } : {}),
      product: {
        title: input.title.slice(0, 80),
        description: input.description,
        aspects: input.aspects,
        imageUrls: input.imageUrls.slice(0, 24),
        ...(input.brand ? { brand: input.brand } : {}),
        ...(input.mpn ? { mpn: input.mpn } : {}),
        ...(input.upc && /^\d{12,13}$/.test(input.upc) ? { upc: [input.upc] } : {}),
      },
    },
  });

  const offer = {
    sku: input.sku,
    marketplaceId: MARKETPLACE,
    format: "FIXED_PRICE",
    availableQuantity: input.quantity,
    categoryId: input.categoryId,
    listingDescription: toHtml(input.description),
    listingPolicies: {
      fulfillmentPolicyId: settings.fulfillmentPolicyId,
      paymentPolicyId: settings.paymentPolicyId,
      returnPolicyId: settings.returnPolicyId,
    },
    pricingSummary: { price: { value: input.price.toFixed(2), currency: "USD" } },
    merchantLocationKey: EBAY_LOCATION_KEY,
  };

  const existing = await findOffer(input.sku);
  let offerId: string;
  const warnings: string[] = [];
  if (existing) {
    offerId = existing.offerId;
    await call("PUT", `/sell/inventory/v1/offer/${offerId}`, { body: offer });
  } else {
    const { data } = await call<{ offerId: string }>("POST", "/sell/inventory/v1/offer", { body: offer });
    offerId = data.offerId;
  }

  let listingId = existing?.status === "PUBLISHED" ? existing.listing?.listingId : undefined;
  if (!listingId || existing?.listing?.listingStatus === "ENDED") {
    const { data } = await call<{ listingId: string; warnings?: { message?: string }[] }>(
      "POST",
      `/sell/inventory/v1/offer/${offerId}/publish`,
      { body: {} },
    );
    listingId = data.listingId;
    for (const w of data.warnings ?? []) if (w.message) warnings.push(w.message);
  }
  return { offerId, listingId, url: listingUrl(listingId), warnings };
}

async function findOffer(sku: string): Promise<Offer | null> {
  const { status, data } = await call<{ offers?: Offer[] }>("GET", "/sell/inventory/v1/offer", {
    query: { sku, marketplace_id: MARKETPLACE },
    // eBay answers "not found" (404, or 400 for a SKU it has never seen) when there's no offer yet.
    okStatuses: [400, 404],
  });
  return status === 200 ? (data?.offers?.[0] ?? null) : null;
}

export async function getOffer(offerId: string): Promise<Offer | null> {
  const { status, data } = await call<Offer>("GET", `/sell/inventory/v1/offer/${offerId}`, { okStatuses: [404] });
  return status === 404 ? null : data;
}

/** Ends a live listing (eBay keeps the offer, so it can be published again later). */
export async function endListing(offerId: string) {
  const offer = await getOffer(offerId);
  if (!offer || offer.status !== "PUBLISHED") return;
  await call("POST", `/sell/inventory/v1/offer/${offerId}/withdraw`, { body: {} });
}

/** Sets how many units are still for sale on a live listing. */
export async function setQuantity(sku: string, offerId: string, quantity: number) {
  await call("POST", "/sell/inventory/v1/bulk_update_price_quantity", {
    body: {
      requests: [
        { sku, shipToLocationAvailability: { quantity }, offers: [{ offerId, availableQuantity: quantity }] },
      ],
    },
  });
}
