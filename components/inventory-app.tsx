"use client";

import { ArrowUpDown, Clock, Heart, Package, Plus, Ruler, Search, Shirt } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ItemStatus, ItemWithImages, JoyLevel } from "@/db/schema";
import { api, money } from "@/lib/client";
import type { InventoryStats } from "@/lib/items";
import { AddItemSheet } from "./add-item-sheet";
import { BuyCheckSheet } from "./buy-check-sheet";
import { ChatDock } from "./chat-dock";
import { ItemDetailSheet } from "./item-detail-sheet";
import { MeasurementsSheet } from "./measurements-sheet";
import { buildTaxonomy } from "./item-form";
import { daysUntil, JOY_OPTIONS, waitLabel } from "./mindful";
import { OutfitSheet } from "./outfit-sheet";
import { StatsView } from "./stats-view";
import { cn, StatusBadge } from "./ui";
import { TimeWorked, WorkTimeProvider, WorkTimeSheet } from "./work-time";

type Tab = ItemStatus | "stats";

/** Chip key for items in the chosen category that have no subcategory. */
const OTHER = "\u0000other";

const TABS: { id: Tab; label: string }[] = [
  { id: "owned", label: "Owned" },
  { id: "for_sale", label: "For sale" },
  { id: "sold", label: "Sold" },
  { id: "considering", label: "Wishlist" },
  { id: "let_go", label: "Let go" },
  { id: "stats", label: "Stats" },
];

const SORTS = [
  { id: "updated", label: "Recently updated" },
  { id: "newest", label: "Newest added" },
  { id: "oldest", label: "Oldest added" },
  { id: "price_desc", label: "Price: high to low" },
  { id: "price_asc", label: "Price: low to high" },
  { id: "name", label: "Name A–Z" },
] as const;
type SortId = (typeof SORTS)[number]["id"];
const SORT_KEY = "inventory-sort";

/**
 * The price a card shows for one unit: sold price, asking price, or what was paid, depending on the
 * tab. Owned items without a paid price fall back to their estimated value or MSRP.
 */
function cardPrice(item: ItemWithImages) {
  return item.status === "sold"
    ? item.soldPrice
    : item.status === "for_sale"
      ? (item.askingPrice ?? item.estimatedValue ?? item.msrp)
      : item.status === "let_go"
        ? item.purchasePrice
        : item.status === "owned"
          ? (item.purchasePrice ?? item.estimatedValue ?? item.msrp)
          : (item.estimatedValue ?? item.msrp ?? item.purchasePrice);
}

/** True when an owned item's card shows an estimate because what was paid isn't recorded. */
const showsEstimate = (item: ItemWithImages) =>
  item.status === "owned" && item.purchasePrice == null && (item.estimatedValue ?? item.msrp) != null;

const cardTotal = (item: ItemWithImages) => {
  const p = cardPrice(item);
  return p == null ? null : p * item.quantity;
};

function sortItems(list: ItemWithImages[], sort: SortId) {
  if (sort === "updated") return list; // The API already returns them most recently updated first.
  const byCreated = (a: ItemWithImages, b: ItemWithImages) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id;
  const sorted = [...list];
  if (sort === "newest") sorted.sort((a, b) => byCreated(b, a));
  else if (sort === "oldest") sorted.sort(byCreated);
  else if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  else {
    const dir = sort === "price_desc" ? -1 : 1;
    sorted.sort((a, b) => {
      const pa = cardTotal(a);
      const pb = cardTotal(b);
      // Items without a price go last either way.
      if (pa == null || pb == null) return pa == null ? (pb == null ? 0 : 1) : -1;
      return (pa - pb) * dir;
    });
  }
  return sorted;
}

export function InventoryApp() {
  const [tab, setTab] = useState<Tab>("owned");
  const [items, setItems] = useState<ItemWithImages[] | null>(null);
  const [stats, setStats] = useState<InventoryStats | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  /** Within the chosen category: a subcategory name, OTHER for items without one, or "" for all. */
  const [subcategory, setSubcategory] = useState("");
  /** A joy rating, "unrated" for items without one, or "" for all. */
  const [joy, setJoy] = useState<JoyLevel | "unrated" | "">("");
  const [sort, setSort] = useState<SortId>("updated");
  const [adding, setAdding] = useState(false);
  const [checkingPurchase, setCheckingPurchase] = useState(false);
  const [tryingOn, setTryingOn] = useState(false);
  const [editingSizes, setEditingSizes] = useState(false);
  const [editingWorkTime, setEditingWorkTime] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Back from eBay's sign-in page (/api/ebay/callback): which item to reopen, and how it went. */
  const [ebayReturn, setEbayReturn] = useState<{ itemId: number | null; result: string } | null>(null);

  // The sort choice is remembered on this device; it's restored when the items load.
  const chooseSort = (next: SortId) => {
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, next);
    } catch {}
  };

  useEffect(() => {
    Promise.all([api<ItemWithImages[]>("/api/items"), api<InventoryStats>("/api/stats")])
      .then(([all, s]) => {
        try {
          const saved = localStorage.getItem(SORT_KEY);
          if (saved && SORTS.some((o) => o.id === saved)) setSort(saved as SortId);
        } catch {}
        setItems(all);
        setStats(s);
        const params = new URLSearchParams(window.location.search);
        const result = params.get("ebay");
        if (result) {
          const itemId = Number(params.get("item")) || null;
          setEbayReturn({ itemId, result });
          if (itemId && all.some((i) => i.id === itemId)) setSelectedId(itemId);
          window.history.replaceState(null, "", window.location.pathname);
        }
      })
      .catch((err: Error) => setLoadError(err.message || "Couldn't load your inventory"));
  }, []);

  const taxonomy = useMemo(() => buildTaxonomy(items ?? []), [items]);
  const categories = Object.keys(taxonomy);

  // Items in this tab and category, before the subcategory and search filters (for the chip counts).
  const inCategory = useMemo(() => {
    if (!items || tab === "stats") return [];
    return items.filter((i) => i.status === tab && (!category || i.category?.trim() === category));
  }, [items, tab, category]);

  const subcategoryChips = useMemo(() => {
    if (!category) return [];
    const counts = new Map<string, number>();
    for (const i of inCategory) {
      const key = i.subcategory?.trim() || OTHER;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    // Biggest groups first, so the useful chips are visible without scrolling.
    const named = (taxonomy[category] ?? [])
      .filter((s) => counts.has(s))
      .map((s) => ({ key: s, label: s, count: counts.get(s)! }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    // "Other" only makes sense next to at least one real subcategory.
    if (named.length && counts.has(OTHER)) named.push({ key: OTHER, label: "Other", count: counts.get(OTHER)! });
    return named;
  }, [inCategory, taxonomy, category]);

  // A chip chosen on another tab may not exist here; then show the whole category.
  const activeSubcategory = subcategoryChips.some((c) => c.key === subcategory) ? subcategory : "";

  const visible = useMemo(() => {
    // Every word must appear somewhere, so "seiko green" finds the Seiko Presage "Mojito" (Green).
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = inCategory.filter((i) => {
      if (activeSubcategory && (i.subcategory?.trim() || OTHER) !== activeSubcategory) return false;
      if (joy && (i.joy ?? "unrated") !== joy) return false;
      const text = [i.name, i.brand, i.model, i.category, i.subcategory, i.description, i.location, i.notes, i.upc]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return sortItems(matches, sort);
  }, [inCategory, query, activeSubcategory, joy, sort]);

  const counts = useMemo(() => {
    const c = { owned: 0, for_sale: 0, sold: 0, considering: 0, let_go: 0 };
    for (const i of items ?? []) c[i.status]++;
    return c;
  }, [items]);

  const selected = items?.find((i) => i.id === selectedId) ?? null;

  const upsert = (item: ItemWithImages) => {
    setItems((list) => {
      const rest = (list ?? []).filter((i) => i.id !== item.id);
      return [item, ...rest];
    });
    void api<InventoryStats>("/api/stats").then(setStats);
  };

  return (
    <WorkTimeProvider>
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-32 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-end justify-between gap-4 pb-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Estimated value</p>
          <p className="tabular text-3xl font-semibold">{stats ? money(stats.totalValue, { whole: true }) : "—"}</p>
          {stats && (
            <p className="text-xs text-muted">
              {stats.counts.totalUnits} {stats.counts.totalUnits === 1 ? "unit" : "units"}
              {stats.counts.forSale > 0 && ` · ${money(stats.forSaleValue, { whole: true })} listed`}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={() => setEditingWorkTime(true)}
            className="flex h-11 w-11 items-center justify-center gap-1.5 rounded-full bg-surface-2 text-sm font-medium hover:bg-border sm:w-auto sm:px-4"
            aria-label="Work time"
            title="Work time"
          >
            <Clock size={18} className="text-accent" />
            <span className="hidden sm:inline">Work time</span>
          </button>
          <button
            onClick={() => setAdding(true)}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-accent-fg shadow-sm hover:brightness-110"
          >
            <Plus size={18} /> Add item
          </button>
        </div>
      </header>
      <div className="flex gap-2 pb-3">
        <button
          onClick={() => setCheckingPurchase(true)}
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-2 px-3.5 text-sm font-medium hover:bg-border sm:flex-none sm:px-4"
        >
          <Heart size={16} className="text-accent" /> Before you buy
        </button>
        <button
          onClick={() => setTryingOn(true)}
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-2 px-3.5 text-sm font-medium hover:bg-border sm:flex-none sm:px-4"
        >
          <Shirt size={16} className="text-accent" /> Try it on
        </button>
        <button
          onClick={() => setEditingSizes(true)}
          className="flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-surface-2 text-sm font-medium hover:bg-border sm:w-auto sm:px-4"
          aria-label="My sizes"
          title="My sizes"
        >
          <Ruler size={16} className="text-accent" />
          <span className="hidden sm:inline">Sizes</span>
        </button>
      </div>

      <nav className="sticky top-0 z-30 -mx-4 bg-background/90 px-4 py-2 backdrop-blur" aria-label="Inventory sections">
        <div className="flex rounded-2xl bg-surface-2 p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? "page" : undefined}
              className={cn(
                "flex min-w-0 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 py-2 text-[13px] font-medium transition-colors sm:gap-1.5 sm:text-sm",
                tab === t.id ? "bg-surface shadow-sm" : "text-muted hover:text-foreground",
              )}
            >
              {t.label}
              {/* Six tabs don't fit a phone with every count, so phones show only the current tab's. */}
              {t.id !== "stats" && items && (
                <span className={cn("tabular text-xs text-muted", tab !== t.id && "hidden sm:inline")}>{counts[t.id]}</span>
              )}
            </button>
          ))}
        </div>
      </nav>

      {loadError && <p className="mt-3 rounded-xl bg-bad/10 px-3 py-2 text-sm text-bad">{loadError}</p>}
      {(ebayReturn?.result === "error" || ebayReturn?.result === "declined") && (
        <p className="mt-3 rounded-xl bg-bad/10 px-3 py-2 text-sm text-bad">
          {ebayReturn.result === "declined" ? "eBay wasn't connected (access was declined)." : "Connecting eBay failed. Try again from an item's Sell screen."}
        </p>
      )}

      {tab === "stats" ? (
        <div className="pt-3">
          <StatsView stats={stats} onOpenItem={setSelectedId} />
        </div>
      ) : (
        <>
          <div className="flex gap-2 pt-3">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface px-3">
              <Search size={16} className="text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                className="min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none sm:text-sm"
              />
            </label>
            {categories.length > 0 && (
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setSubcategory("");
                }}
                className="w-28 shrink-0 rounded-xl border border-border bg-surface px-2 text-sm sm:w-44"
                aria-label="Filter by category"
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
            <select
              value={joy}
              onChange={(e) => setJoy(e.target.value as JoyLevel | "unrated" | "")}
              className="w-24 shrink-0 rounded-xl border border-border bg-surface px-2 text-sm sm:w-36"
              aria-label="Filter by joy"
            >
              <option value="">Any joy</option>
              {JOY_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
              <option value="unrated">Not rated</option>
            </select>
          </div>

          {subcategoryChips.length > 0 && (
            <div
              className="-mx-4 flex gap-2 overflow-x-auto px-4 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="group"
              aria-label={`Filter ${category}`}
            >
              {[{ key: "", label: "All", count: inCategory.length }, ...subcategoryChips].map((chip) => (
                <button
                  key={chip.key || "all"}
                  onClick={(e) => {
                    setSubcategory(chip.key);
                    e.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
                  }}
                  aria-pressed={activeSubcategory === chip.key}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm",
                    activeSubcategory === chip.key ? "border-accent bg-accent text-accent-fg" : "border-border bg-surface text-foreground",
                  )}
                >
                  {chip.label}
                  <span className={activeSubcategory === chip.key ? "opacity-80" : "text-muted"}>{chip.count}</span>
                </button>
              ))}
            </div>
          )}

          {items === null && !loadError ? (
            <p className="py-16 text-center text-sm text-muted">Loading…</p>
          ) : visible.length === 0 ? (
            <EmptyState
              tab={tab}
              filtered={Boolean(query || category || activeSubcategory || joy)}
              onAdd={() => (tab === "considering" ? setCheckingPurchase(true) : setAdding(true))}
            />
          ) : (
            <>
            <div className="flex items-center justify-between gap-2 pt-3">
              <p className="tabular text-xs text-muted">
                {visible.length} {visible.length === 1 ? "item" : "items"}
              </p>
              <label className="relative flex items-center gap-1.5 text-sm text-muted">
                <ArrowUpDown size={14} className="pointer-events-none" />
                <span className="sr-only">Sort by</span>
                <select
                  value={sort}
                  onChange={(e) => chooseSort(e.target.value as SortId)}
                  className="rounded-lg bg-transparent py-1 pr-1 text-sm font-medium text-foreground outline-none"
                  aria-label="Sort items"
                >
                  {SORTS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <ul className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((item) => (
                <li key={item.id} className="min-w-0">
                  <ItemCard item={item} onClick={() => setSelectedId(item.id)} />
                </li>
              ))}
            </ul>
            </>
          )}
        </>
      )}

      {tryingOn && (
        <OutfitSheet onClose={() => setTryingOn(false)} onSaved={upsert} onOpenItem={setSelectedId} />
      )}
      {checkingPurchase && (
        <BuyCheckSheet
          onClose={() => setCheckingPurchase(false)}
          onOpenItem={setSelectedId}
          onSaved={(item) => {
            upsert(item);
            setCheckingPurchase(false);
            setTab(item.status);
          }}
        />
      )}
      {editingSizes && <MeasurementsSheet onClose={() => setEditingSizes(false)} />}
      {editingWorkTime && <WorkTimeSheet onClose={() => setEditingWorkTime(false)} />}
      {adding && (
      <AddItemSheet
        onClose={() => setAdding(false)}
        defaultStatus={tab === "stats" || tab === "considering" ? "owned" : tab}
        taxonomy={taxonomy}
        onSaved={(item) => {
          upsert(item);
          setAdding(false);
          if (tab !== item.status && tab !== "stats") setTab(item.status);
        }}
      />
      )}
      <ItemDetailSheet
        key={selectedId ?? "none"}
        item={selected}
        taxonomy={taxonomy}
        onClose={() => setSelectedId(null)}
        onChanged={upsert}
        onOpenItem={setSelectedId}
        allItems={items ?? []}
        ebayJustConnected={ebayReturn?.result === "connected" && ebayReturn.itemId === selectedId}
        onDeleted={(id) => {
          setSelectedId(null);
          setItems((list) => (list ?? []).filter((i) => i.id !== id));
          void api<InventoryStats>("/api/stats").then(setStats);
        }}
      />
      <ChatDock onItemSaved={upsert} />
    </div>
    </WorkTimeProvider>
  );
}

function ItemCard({ item, onClick }: { item: ItemWithImages; onClick: () => void }) {
  const cover = item.images.find((i) => i.isPrimary) ?? item.images[0];
  const price = cardPrice(item);
  return (
    <button onClick={onClick} className="group flex h-full w-full flex-col overflow-hidden rounded-2xl bg-surface text-left shadow-sm transition-shadow hover:shadow-md">
      <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-surface-2">
        {cover ? (
          <img src={`/api/images/${cover.path}`} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center text-muted/60">
            <Package size={36} strokeWidth={1.5} />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1 p-3">
        <p className="line-clamp-2 text-sm font-medium leading-snug">
          {item.joy === "sparks" && (
            <span title="Sparks joy" className="mr-1">
              ✨
            </span>
          )}
          {item.name}
        </p>
        <div className="flex items-center justify-between gap-2">
          <span className="tabular text-sm font-semibold">
            {money(price == null ? null : price * item.quantity, { whole: true })}
            {showsEstimate(item) && (
              <span className="font-normal text-muted" title="Estimated value; what you paid isn't recorded">
                {" "}
                est.
              </span>
            )}
            {item.quantity > 1 && <span className="font-normal text-muted"> · ×{item.quantity}</span>}
          </span>
          {item.status !== "owned" && item.status !== "considering" && <StatusBadge status={item.status} />}
        </div>
        <TimeWorked price={price == null ? null : price * item.quantity} />
        {item.status === "let_go" ? (
          <p className="truncate text-xs text-muted">
            {[item.letGoMethod, item.letGoDate && new Date(`${item.letGoDate}T00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" })]
              .filter(Boolean)
              .join(" · ") || item.subcategory || item.category}
          </p>
        ) : item.status === "considering" ? (
          <p
            className={cn(
              "truncate text-xs font-medium",
              item.considerUntil && daysUntil(item.considerUntil) > 0 ? "text-muted" : "text-accent",
            )}
          >
            {waitLabel(item.considerUntil)}
          </p>
        ) : (
          (item.subcategory || item.category) && (
            <p className="truncate text-xs text-muted">{item.subcategory || item.category}</p>
          )
        )}
      </div>
    </button>
  );
}

function EmptyState({ tab, filtered, onAdd }: { tab: ItemStatus; filtered: boolean; onAdd: () => void }) {
  const text = filtered
    ? "Nothing matches your search."
    : {
        owned: "Nothing here yet. Add your first item by scanning its barcode, snapping a photo, or typing it in.",
        for_sale: "Nothing listed. Open an item and tap “Sell this” to move it here.",
        sold: "Items you mark as sold show up here with what you made.",
        let_go:
          "Things you donate, give away or throw out show up here, with a log of why you let them go. Open an item and tap “Let it go”.",
        considering:
          "Thinking about buying something? Check it against what you own first, and give it a few days on your wishlist before you decide.",
      }[tab];
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <Package size={40} strokeWidth={1.5} className="text-muted/60" />
      <p className="max-w-xs text-sm text-muted">{text}</p>
      {!filtered && (tab === "owned" || tab === "considering") && (
        <button onClick={onAdd} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-fg">
          {tab === "owned" ? "Add an item" : "Before you buy"}
        </button>
      )}
    </div>
  );
}
