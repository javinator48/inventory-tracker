"use client";

import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Images,
  Link2,
  PartyPopper,
  RefreshCw,
  Settings2,
  Sparkles,
  Store,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { ItemWithImages, Listing, ListingPlatform } from "@/db/schema";
import { api, jsonBody, money } from "@/lib/client";
import { Button, cn, ErrorNote, Field, Input, Sheet, Spinner, Textarea } from "./ui";

const PLATFORMS: { id: ListingPlatform; label: string; short: string }[] = [
  { id: "ebay", label: "eBay", short: "eBay" },
  { id: "facebook", label: "Facebook Marketplace", short: "Facebook" },
  { id: "depop", label: "Depop", short: "Depop" },
];

/** Where to create a listing by hand. On a phone these open the platform's app if it's installed. */
const CREATE_URL: Record<Exclude<ListingPlatform, "ebay">, string> = {
  facebook: "https://www.facebook.com/marketplace/create/item",
  depop: "https://www.depop.com/products/create/",
};

const CONDITIONS: Record<Exclude<ListingPlatform, "ebay">, string[]> = {
  facebook: ["New", "Used - Like New", "Used - Good", "Used - Fair"],
  depop: ["Brand new", "Like new", "Used - Excellent", "Used - Good", "Used - Fair"],
};

const EBAY_CONDITION_LABEL: Record<string, string> = {
  NEW: "New",
  NEW_OTHER: "New (other)",
  NEW_WITH_DEFECTS: "New with defects",
  LIKE_NEW: "Like new",
  PRE_OWNED_EXCELLENT: "Pre-owned – Excellent",
  USED_EXCELLENT: "Used / Pre-owned",
  PRE_OWNED_FAIR: "Pre-owned – Fair",
  USED_VERY_GOOD: "Used – Very good",
  USED_GOOD: "Used – Good",
  USED_ACCEPTABLE: "Used – Acceptable",
  FOR_PARTS_OR_NOT_WORKING: "For parts or not working",
};

const STATUS: Record<Listing["status"], { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-surface-2 text-muted" },
  listed: { label: "Live", className: "bg-good/15 text-good" },
  ended: { label: "Ended", className: "bg-surface-2 text-muted" },
  sold: { label: "Sold", className: "bg-accent/15 text-accent" },
};

type EbayState = { configured: boolean; connected: boolean; ready: boolean };
type Edits = Pick<Listing, "title" | "description" | "price" | "condition" | "category">;

const editsOf = (l: Listing): Edits => ({
  title: l.title,
  description: l.description,
  price: l.price,
  condition: l.condition,
  category: l.category,
});

/** Saves the item's photos to the phone (share sheet when it can take files, otherwise downloads). */
async function savePhotos(item: ItemWithImages) {
  const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "photo";
  const files = await Promise.all(
    item.images.map(async (img, i) => {
      const blob = await (await fetch(`/api/images/${img.path}`)).blob();
      const ext = blob.type.split("/")[1]?.replace("jpeg", "jpg") ?? "jpg";
      return new File([blob], `${slug}-${i + 1}.${ext}`, { type: blob.type });
    }),
  );
  if (navigator.canShare?.({ files })) {
    await navigator.share({ files }).catch((err: Error) => {
      if (err.name !== "AbortError") throw err;
    });
    return;
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

/** "Sell": Claude writes an eBay, Facebook Marketplace and Depop listing; eBay posts directly, the others are posted by hand. */
export function ListingSheet({
  item,
  onClose,
  onItemChanged,
  onMarkForSale,
  onRecordSale,
  ebayJustConnected,
}: {
  item: ItemWithImages;
  onClose: () => void;
  onItemChanged: () => void;
  /** Skips the listings: just mark the item for sale with an asking price. */
  onMarkForSale: () => void;
  /** Opens "Mark sold", prefilled for a sale on this platform. */
  onRecordSale: (sale: { platform: string; price: number | null; quantity?: number }) => void;
  ebayJustConnected?: boolean;
}) {
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [ebay, setEbay] = useState<EbayState | null>(null);
  const [platform, setPlatform] = useState<ListingPlatform>("ebay");
  const [edits, setEdits] = useState<Record<number, Edits>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(ebayJustConnected ? "eBay is connected." : null);
  const [setupOpen, setSetupOpen] = useState(false);

  const load = useCallback(
    () =>
      api<{ listings: Listing[]; ebay: EbayState }>(`/api/items/${item.id}/listings`).then((r) => {
        setListings(r.listings);
        setEbay(r.ebay);
        return r;
      }),
    [item.id],
  );

  useEffect(() => {
    api<{ listings: Listing[]; ebay: EbayState }>(`/api/items/${item.id}/listings`)
      .then((r) => {
        setListings(r.listings);
        setEbay(r.ebay);
        if (ebayJustConnected && r.ebay.connected && !r.ebay.ready) setSetupOpen(true);
      })
      .catch((err: Error) => {
        setError(err.message || "Couldn't load listings");
        setListings([]);
      });
  }, [item.id, ebayJustConnected]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const replace = (row: Listing) => {
    setListings((list) => (list ?? []).map((l) => (l.id === row.id ? row : l)));
    setEdits((all) => {
      const rest = { ...all };
      delete rest[row.id];
      return rest;
    });
  };

  const writeDrafts = () =>
    run("draft", async () => {
      const r = await api<{ listings: Listing[] }>(`/api/items/${item.id}/listings`, { method: "POST" });
      setListings(r.listings);
      setEdits({});
    });

  const listing = listings?.find((l) => l.platform === platform) ?? null;
  const current = listing ? (edits[listing.id] ?? editsOf(listing)) : null;
  const dirty = Boolean(listing && edits[listing.id]);

  /** Saves pending edits first, so posting and copying always use what's on screen. */
  const saveEdits = async (): Promise<Listing | null> => {
    if (!listing) return null;
    if (!edits[listing.id]) return listing;
    const row = await api<Listing>(`/api/items/${item.id}/listings/${listing.id}`, jsonBody(edits[listing.id], "PATCH"));
    replace(row);
    return row;
  };

  const patch = (data: Record<string, unknown>, label = "save") =>
    listing &&
    run(label, async () => {
      await saveEdits();
      replace(await api<Listing>(`/api/items/${item.id}/listings/${listing.id}`, jsonBody(data, "PATCH")));
      if (data.status) onItemChanged();
    });

  const postToEbay = () =>
    listing &&
    run("post", async () => {
      await saveEdits();
      const wasLive = listing.status === "listed";
      const r = await api<{ listing: Listing; warnings: string[] }>(`/api/items/${item.id}/listings/${listing.id}/publish`, {
        method: "POST",
      });
      replace(r.listing);
      onItemChanged();
      setNotice(
        `${wasLive ? "Updated your eBay listing." : "It's live on eBay!"}${r.warnings.length ? ` eBay notes: ${r.warnings.join(" ")}` : ""}`,
      );
    });

  const end = () =>
    listing &&
    run("end", async () => {
      replace(await api<Listing>(`/api/items/${item.id}/listings/${listing.id}/end`, { method: "POST" }));
    });

  const [copied, setCopied] = useState<string | null>(null);
  const copy = (key: string, text: string) =>
    run(`copy:${key}`, async () => {
      await saveEdits();
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    });

  const priceAdvice = listings?.find((l) => l.details?.priceAdvice)?.details?.priceAdvice;
  const setField = <K extends keyof Edits>(key: K, value: Edits[K]) =>
    listing && current && setEdits({ ...edits, [listing.id]: { ...current, [key]: value } });

  return (
    <Sheet open onClose={onClose} title={`Sell · ${item.name}`}>
      <div className="flex flex-col gap-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        {notice && (
          <p className="flex items-start gap-2 rounded-xl bg-good/10 px-3 py-2 text-sm text-good">
            <PartyPopper size={16} className="mt-0.5 shrink-0" /> {notice}
          </p>
        )}

        {listings == null ? (
          <div className="flex justify-center py-12">
            <Spinner className="size-6 text-accent" />
          </div>
        ) : listings.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <Store size={32} className="text-accent" />
            <p className="text-sm text-muted">
              Claude looks up what this has sold for, picks a price, and writes a listing for eBay, Facebook Marketplace and
              Depop from your photos and details. You can edit everything before it goes up.
            </p>
            <Button variant="primary" onClick={writeDrafts} disabled={busy === "draft"}>
              {busy === "draft" ? <Spinner /> : <Sparkles size={16} />}
              {busy === "draft" ? "Researching prices and writing…" : "Write my listings"}
            </Button>
            {item.images.length === 0 && <p className="text-xs text-warn">Add a photo first: listings without photos rarely sell.</p>}
            {item.status === "owned" && (
              <button type="button" onClick={onMarkForSale} className="text-xs text-muted underline underline-offset-2">
                Or just mark it for sale
              </button>
            )}
          </div>
        ) : (
          <>
            {priceAdvice && (
              <div className="flex flex-col gap-1 rounded-2xl bg-surface-2 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">
                    {priceAdvice.low != null && priceAdvice.high != null
                      ? `Recently sold for ${money(priceAdvice.low)}–${money(priceAdvice.high)}`
                      : "Price research"}
                  </p>
                  <Button size="sm" variant="ghost" onClick={writeDrafts} disabled={busy != null} aria-label="Rewrite drafts">
                    {busy === "draft" ? <Spinner /> : <RefreshCw size={14} />} Rewrite
                  </Button>
                </div>
                <p className="text-muted">{priceAdvice.reasoning}</p>
                {priceAdvice.sources.length > 0 && (
                  <p className="text-xs text-muted">
                    {priceAdvice.sources.slice(0, 3).map((s, i) => (
                      <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        {i > 0 && " · "}
                        {s.title.slice(0, 40)}
                      </a>
                    ))}
                  </p>
                )}
              </div>
            )}

            <div className="flex rounded-xl bg-surface-2 p-1 text-sm" role="tablist" aria-label="Marketplace">
              {PLATFORMS.map((p) => {
                const l = listings.find((x) => x.platform === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={platform === p.id}
                    onClick={() => setPlatform(p.id)}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium",
                      platform === p.id ? "bg-surface shadow-sm" : "text-muted",
                    )}
                  >
                    {p.short}
                    {l?.status === "listed" && <span className="size-1.5 rounded-full bg-good" aria-label="live" />}
                    {l?.status === "sold" && <Check size={13} className="text-accent" aria-label="sold" />}
                  </button>
                );
              })}
            </div>

            {listing && current && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS[listing.status].className)}>
                    {STATUS[listing.status].label}
                  </span>
                  {listing.url && (
                    <a href={listing.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-accent underline-offset-2 hover:underline">
                      View listing <ExternalLink size={13} />
                    </a>
                  )}
                  {listing.listedAt && listing.status === "listed" && (
                    <span className="ml-auto text-xs text-muted">since {new Date(listing.listedAt).toLocaleDateString()}</span>
                  )}
                </div>

                {listing.platform === "ebay" && (listing.details?.soldQuantity ?? 0) > 0 && item.status !== "sold" && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-accent/10 px-3 py-2 text-sm">
                    <span>
                      {listing.details!.soldQuantity} sold on eBay 🎉
                    </span>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => onRecordSale({ platform: "eBay", price: listing.price, quantity: listing.details!.soldQuantity })}
                    >
                      Record the sale
                    </Button>
                  </div>
                )}

                <Field label={listing.platform === "ebay" ? `Title (${current.title.length}/80)` : "Title"}>
                  <Input
                    value={current.title}
                    maxLength={listing.platform === "ebay" ? 80 : 150}
                    onChange={(e) => setField("title", e.target.value)}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={item.quantity > 1 ? "Price (each)" : "Price"}>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="1"
                      value={current.price ?? ""}
                      onChange={(e) => setField("price", e.target.value === "" ? null : Number(e.target.value))}
                    />
                  </Field>
                  {listing.platform === "ebay" ? (
                    <Field label="Condition">
                      <p className="py-2.5 text-sm text-muted">
                        {listing.condition ? (EBAY_CONDITION_LABEL[listing.condition] ?? listing.condition) : "Picked when you post"}
                      </p>
                    </Field>
                  ) : (
                    <Field label="Condition">
                      <select
                        value={current.condition ?? ""}
                        onChange={(e) => setField("condition", e.target.value || null)}
                        className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-base text-foreground sm:text-sm"
                      >
                        <option value="">—</option>
                        {CONDITIONS[listing.platform].map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
                {listing.platform !== "ebay" ? (
                  <Field label="Category">
                    <Input value={current.category ?? ""} onChange={(e) => setField("category", e.target.value || null)} />
                  </Field>
                ) : (
                  listing.category && <p className="text-xs text-muted">eBay category: {listing.category.replace(/^\d+ · /, "")}</p>
                )}
                <Field label="Description">
                  <Textarea rows={8} value={current.description} onChange={(e) => setField("description", e.target.value)} />
                </Field>
                {dirty && (
                  <Button size="sm" className="self-start" onClick={() => void run("save", async () => void (await saveEdits()))} disabled={busy != null}>
                    {busy === "save" ? <Spinner /> : <Check size={15} />} Save changes
                  </Button>
                )}

                {listing.platform === "ebay" ? (
                  <EbayActions
                    itemId={item.id}
                    listing={listing}
                    ebay={ebay}
                    busy={busy}
                    hasPhotos={item.images.length > 0}
                    setupOpen={setupOpen}
                    onSetupOpen={setSetupOpen}
                    onSetupSaved={() => void load()}
                    onPost={postToEbay}
                    onEnd={end}
                    onAspects={(aspects) => patch({ aspects })}
                  />
                ) : (
                  <ManualSteps
                    platform={listing.platform}
                    listing={listing}
                    current={current}
                    busy={busy}
                    copied={copied}
                    onCopy={copy}
                    onSavePhotos={() => run("photos", () => savePhotos(item))}
                    hasPhotos={item.images.length > 0}
                    onPosted={(url) => patch({ status: "listed", url }, "posted")}
                    onUrl={(url) => patch({ url }, "url")}
                    onEnded={() => patch({ status: "ended" }, "end")}
                    onRelist={() => patch({ status: "draft" }, "relist")}
                    onSold={() => onRecordSale({ platform: PLATFORMS.find((p) => p.id === listing.platform)!.label, price: listing.price })}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function CopyButton({
  k,
  text,
  label,
  copied,
  busy,
  onCopy,
}: {
  k: string;
  text: string;
  label: string;
  copied: string | null;
  busy: string | null;
  onCopy: (key: string, text: string) => void;
}) {
  return (
    <Button size="sm" onClick={() => onCopy(k, text)} disabled={busy != null}>
      {copied === k ? <Check size={15} className="text-good" /> : <ClipboardCopy size={15} />} {copied === k ? "Copied" : label}
    </Button>
  );
}

function ManualSteps({
  platform,
  listing,
  current,
  busy,
  copied,
  onCopy,
  onSavePhotos,
  hasPhotos,
  onPosted,
  onUrl,
  onEnded,
  onRelist,
  onSold,
}: {
  platform: Exclude<ListingPlatform, "ebay">;
  listing: Listing;
  current: Edits;
  busy: string | null;
  copied: string | null;
  onCopy: (key: string, text: string) => void;
  onSavePhotos: () => void;
  hasPhotos: boolean;
  onPosted: (url: string | null) => void;
  onUrl: (url: string | null) => void;
  onEnded: () => void;
  onRelist: () => void;
  onSold: () => void;
}) {
  const [url, setUrl] = useState(listing.url ?? "");
  const name = platform === "facebook" ? "Facebook Marketplace" : "Depop";

  if (listing.status === "listed") {
    return (
      <div className="flex flex-col gap-2 rounded-2xl border border-border p-3">
        {!listing.url && (
          <div className="flex gap-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste the listing's link (optional)" inputMode="url" />
            <Button size="sm" onClick={() => onUrl(url.trim() || null)} disabled={busy != null || !url.trim()} aria-label="Save link">
              <Link2 size={15} />
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={onSold}>
            Sold it here
          </Button>
          <Button size="sm" onClick={onEnded} disabled={busy != null}>
            <X size={15} /> I took it down
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border p-3">
      <p className="text-sm text-muted">
        {name} doesn&apos;t let apps post for you, so it takes a minute by hand. Everything&apos;s ready to paste:
      </p>
      <ol className="flex flex-col gap-3 text-sm">
        <li className="flex flex-col gap-1.5">
          <span className="font-medium">1. Copy the details</span>
          <div className="flex flex-wrap gap-2">
            <CopyButton k="title" text={current.title} label="Title" copied={copied} busy={busy} onCopy={onCopy} />
            <CopyButton k="description" text={current.description} label="Description" copied={copied} busy={busy} onCopy={onCopy} />
            {current.price != null && (
              <CopyButton k="price" text={String(current.price)} label={`Price ${money(current.price)}`} copied={copied} busy={busy} onCopy={onCopy} />
            )}
          </div>
        </li>
        <li className="flex flex-col gap-1.5">
          <span className="font-medium">2. Save the photos to your phone</span>
          <Button size="sm" className="self-start" onClick={onSavePhotos} disabled={busy != null || !hasPhotos}>
            {busy === "photos" ? <Spinner /> : <Images size={15} />} Save photos
          </Button>
        </li>
        <li className="flex flex-col gap-1.5">
          <span className="font-medium">3. Create the listing and paste</span>
          <a
            href={CREATE_URL[platform]}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-2 self-start rounded-xl bg-surface-2 px-3 font-medium hover:bg-border"
          >
            <ExternalLink size={15} /> Open {name}
          </a>
          {(current.condition || current.category) && (
            <span className="text-xs text-muted">
              Pick {[current.condition && `condition “${current.condition}”`, current.category && `category “${current.category}”`].filter(Boolean).join(" and ")}.
            </span>
          )}
        </li>
        <li className="flex flex-col gap-1.5">
          <span className="font-medium">4. Done? Keep track of it here</span>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste the listing's link (optional)" inputMode="url" />
          <Button size="sm" variant="primary" className="self-start" onClick={() => onPosted(url.trim() || null)} disabled={busy != null}>
            {busy === "posted" ? <Spinner /> : <Check size={15} />} I posted it
          </Button>
        </li>
      </ol>
      {listing.status !== "draft" && (
        <Button size="sm" variant="ghost" className="self-start" onClick={onRelist} disabled={busy != null}>
          <Undo2 size={15} /> Mark as a draft again
        </Button>
      )}
    </div>
  );
}

function EbayActions({
  itemId,
  listing,
  ebay,
  busy,
  hasPhotos,
  setupOpen,
  onSetupOpen,
  onSetupSaved,
  onPost,
  onEnd,
  onAspects,
}: {
  itemId: number;
  listing: Listing;
  ebay: EbayState | null;
  busy: string | null;
  hasPhotos: boolean;
  setupOpen: boolean;
  onSetupOpen: (open: boolean) => void;
  onSetupSaved: () => void;
  onPost: () => void;
  onEnd: () => void;
  onAspects: (aspects: Record<string, string>) => void;
}) {
  if (!ebay?.configured) {
    return (
      <div className="flex flex-col gap-1.5 rounded-2xl border border-border p-3 text-sm">
        <p className="font-medium">Post to eBay automatically</p>
        <p className="text-muted">
          This needs free eBay developer keys in the app&apos;s <code>.env.local</code> (see “Selling on eBay” in the README).
          Until then, copy the title and description into the eBay app.
        </p>
      </div>
    );
  }
  if (!ebay.connected) {
    return (
      <div className="flex flex-col gap-2 rounded-2xl border border-border p-3 text-sm">
        <p className="text-muted">Connect your eBay account once, and listings post straight from here.</p>
        <a
          href={`/api/ebay/connect?item=${itemId}`}
          className="inline-flex h-9 items-center gap-2 self-start rounded-xl bg-accent px-3 font-medium text-accent-fg hover:brightness-110"
        >
          <Store size={15} /> Connect eBay
        </a>
      </div>
    );
  }
  if (!ebay.ready || setupOpen) {
    return (
      <EbaySetup
        onSaved={() => {
          onSetupOpen(false);
          onSetupSaved();
        }}
        onCancel={ebay.ready ? () => onSetupOpen(false) : undefined}
      />
    );
  }

  const live = listing.status === "listed";
  return (
    <div className="flex flex-col gap-3">
      <AspectsEditor aspects={listing.details?.aspects ?? {}} onSave={onAspects} busy={busy} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" className="flex-[2]" onClick={onPost} disabled={busy != null || !hasPhotos || !listing.price}>
          {busy === "post" ? <Spinner /> : <Store size={16} />}
          {busy === "post" ? (live ? "Updating…" : "Posting to eBay…") : live ? "Update on eBay" : listing.status === "draft" ? "Post to eBay" : "Post again"}
        </Button>
        {live && (
          <Button className="flex-1" onClick={onEnd} disabled={busy != null}>
            {busy === "end" ? <Spinner /> : <X size={16} />} End listing
          </Button>
        )}
        <Button className="flex-none" onClick={() => onSetupOpen(true)} aria-label="eBay settings">
          <Settings2 size={16} />
        </Button>
      </div>
      {busy === "post" && <p className="text-xs text-muted">Uploading photos, choosing the category and item specifics… this takes about a minute.</p>}
      {!hasPhotos && <p className="text-xs text-warn">eBay needs at least one photo.</p>}
    </div>
  );
}

/** eBay item specifics (Brand, Model, Size…). Claude fills them when posting; edits here win. */
function AspectsEditor({
  aspects,
  onSave,
  busy,
}: {
  aspects: Record<string, string>;
  onSave: (aspects: Record<string, string>) => void;
  busy: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<[string, string][]>(() => Object.entries(aspects));
  const entries = Object.entries(aspects);
  if (!open) {
    return (
      <button type="button" onClick={() => { setRows([...entries, ["", ""]]); setOpen(true); }} className="self-start text-xs text-muted underline underline-offset-2">
        Item specifics{entries.length ? ` (${entries.length}): ${entries.slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(", ")}${entries.length > 3 ? "…" : ""}` : ": filled in when you post"}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-surface-2 p-3">
      <p className="text-xs text-muted">Item specifics. Claude fills in the rest when you post; anything you set here is kept.</p>
      {rows.map(([k, v], i) => (
        <div key={i} className="grid grid-cols-2 gap-2">
          <Input value={k} placeholder="Name, e.g. Brand" onChange={(e) => setRows(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <Input value={v} placeholder="Value" onChange={(e) => setRows(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
        </div>
      ))}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setRows([...rows, ["", ""]])}>
          Add
        </Button>
        <Button size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy != null}
          onClick={() => {
            onSave(Object.fromEntries(rows.filter(([k, v]) => k.trim() && v.trim()).map(([k, v]) => [k.trim(), v.trim()])));
            setOpen(false);
          }}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

type Policy = { id: string; name: string; description: string | null };
type EbayStatus = {
  configured: boolean;
  connection: { connectedAt: string } | null;
  settings: { postalCode: string; fulfillmentPolicyId: string; paymentPolicyId: string; returnPolicyId: string } | null;
  policies: Record<"fulfillment" | "payment" | "return", Policy[]> | null;
  policyError: string | null;
};

/** One-time eBay setup: ship-from ZIP and which shipping, payment and return policies listings use. */
function EbaySetup({ onSaved, onCancel }: { onSaved: () => void; onCancel?: () => void }) {
  const [status, setStatus] = useState<EbayStatus | null>(null);
  const [form, setForm] = useState({ postalCode: "", fulfillmentPolicyId: "", paymentPolicyId: "", returnPolicyId: "" });
  const [busy, setBusy] = useState<"save" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<EbayStatus>("/api/ebay")
      .then((s) => {
        setStatus(s);
        const first = (k: "fulfillment" | "payment" | "return") => s.policies?.[k][0]?.id ?? "";
        setForm({
          postalCode: s.settings?.postalCode ?? "",
          fulfillmentPolicyId: s.settings?.fulfillmentPolicyId ?? first("fulfillment"),
          paymentPolicyId: s.settings?.paymentPolicyId ?? first("payment"),
          returnPolicyId: s.settings?.returnPolicyId ?? first("return"),
        });
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      await api("/api/ebay", jsonBody(form, "PUT"));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!confirm("Disconnect your eBay account? Live listings stay up on eBay.")) return;
    setBusy("disconnect");
    try {
      await api("/api/ebay", { method: "DELETE" });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't disconnect");
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return (
      <div className="flex justify-center py-4">
        {error ? <ErrorNote>{error}</ErrorNote> : <Spinner className="text-accent" />}
      </div>
    );
  }

  const missing = status.policies && (["fulfillment", "payment", "return"] as const).filter((k) => status.policies![k].length === 0);
  const select = (key: "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId", kind: "fulfillment" | "payment" | "return", label: string) => (
    <Field label={label}>
      <select
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-base text-foreground sm:text-sm"
      >
        {(status.policies?.[kind] ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border p-3">
      <p className="text-sm font-medium">eBay setup</p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {status.policyError && <ErrorNote>{status.policyError}</ErrorNote>}
      {missing && missing.length > 0 && (
        <p className="text-sm text-warn">
          Your eBay account has no {missing.join(", ")} polic{missing.length > 1 ? "ies" : "y"} yet. Create them in eBay Seller Hub →
          Account → Business policies (shipping, payment, returns), then come back.
        </p>
      )}
      <Field label="Ships from (ZIP code)">
        <Input value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} inputMode="numeric" placeholder="94103" />
      </Field>
      {status.policies && (
        <>
          {select("fulfillmentPolicyId", "fulfillment", "Shipping policy")}
          {select("paymentPolicyId", "payment", "Payment policy")}
          {select("returnPolicyId", "return", "Return policy")}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          onClick={save}
          disabled={busy != null || !form.postalCode.trim() || !form.fulfillmentPolicyId || !form.paymentPolicyId || !form.returnPolicyId}
        >
          {busy === "save" ? <Spinner /> : <Check size={15} />} Save
        </Button>
        {onCancel && (
          <Button size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" variant="ghost" className="ml-auto text-muted" onClick={disconnect} disabled={busy != null}>
          Disconnect eBay
        </Button>
      </div>
    </div>
  );
}
