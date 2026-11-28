"use client";

import { BadgeDollarSign, Camera, Check, Feather, HeartOff, ImagePlus, Pencil, RefreshCw, Sparkles, Star, Store, Tag, Trash2, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import type { ItemWithImages } from "@/db/schema";
import { api, jsonBody, money, resizeImage, signedMoney } from "@/lib/client";
import type { BuyCheck, ValueEstimate } from "@/lib/types";
import { ItemForm, toPayload, valuesFromItem, type ItemFormValues, type Taxonomy } from "./item-form";
import { JoyJournal } from "./joy-journal";
import { ListingSheet } from "./listing-sheet";
import { daysUntil, JoyPicker, VerdictView, waitLabel } from "./mindful";
import { Button, cn, ErrorNote, Field, Input, Sheet, Spinner, StatusBadge, Textarea } from "./ui";
import { TimeWorked } from "./work-time";

type Mode = "view" | "edit" | "list" | "sell" | "bought" | "letGo";

/** Quick picks for how an item was let go; the field also takes free text, e.g. "Gave to Sam". */
const LET_GO_METHODS = ["Donated", "Gave away", "Recycled", "Thrown out", "Returned"];

/** Key this by item id so switching items resets its state. */
export function ItemDetailSheet({
  item,
  onClose,
  onChanged,
  onDeleted,
  onOpenItem,
  taxonomy,
  allItems,
  ebayJustConnected,
}: {
  item: ItemWithImages | null;
  onClose: () => void;
  onChanged: (item: ItemWithImages) => void;
  onDeleted: (id: number) => void;
  onOpenItem: (id: number) => void;
  taxonomy: Taxonomy;
  /** Every item, for thumbnails of the owned items a wishlist verdict mentions. */
  allItems: ItemWithImages[];
  /** Back from connecting eBay: reopen the Sell sheet. */
  ebayJustConnected?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("view");
  const [values, setValues] = useState<ItemFormValues | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<ValueEstimate | null>(null);
  const [imageIndex, setImageIndex] = useState(0);
  const [enhanceOpen, setEnhanceOpen] = useState(false);
  const [listingOpen, setListingOpen] = useState(Boolean(ebayJustConnected));
  const [saleNotice, setSaleNotice] = useState<string | null>(null);
  const [askingPrice, setAskingPrice] = useState("");
  const [sale, setSale] = useState({ quantity: "", price: "", date: "", platform: "" });
  const [bought, setBought] = useState({ price: "", date: "" });
  const [letGoForm, setLetGoForm] = useState({ method: "", date: "", reason: "", gratitude: "" });
  const photoInput = useRef<HTMLInputElement>(null);
  // Separate input with `capture`: Android's photo picker (used for plain accept="image/*") has no camera option.
  const cameraInput = useRef<HTMLInputElement>(null);

  if (!item) return null;

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const patch = (data: Record<string, unknown>) =>
    run("save", async () => {
      onChanged(await api<ItemWithImages>(`/api/items/${item.id}`, jsonBody(data, "PATCH")));
      setMode("view");
    });

  const sell = () =>
    run("save", async () => {
      const { sold, remaining, followUp } = await api<{
        sold: ItemWithImages;
        remaining: ItemWithImages | null;
        followUp: { ended: string[]; updated: string[]; reminders: string[] };
      }>(
        `/api/items/${item.id}/sell`,
        jsonBody({
          quantity: Number(sale.quantity) || item.quantity,
          soldPrice: sale.price || null,
          soldDate: sale.date || null,
          soldPlatform: sale.platform || null,
        }),
      );
      // A partial sale splits off a new sold item; stay on the unsold remainder.
      onChanged(sold);
      if (remaining) onChanged(remaining);
      setSaleNotice(
        [
          followUp.ended.length ? `Ended your ${followUp.ended.join(" and ")} listing.` : "",
          followUp.updated.length ? `Updated the quantity on ${followUp.updated.join(" and ")}.` : "",
          followUp.reminders.length ? `Don't forget: ${followUp.reminders.join("; ")}.` : "",
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
      setMode("view");
    });

  const letGoOf = () =>
    run("save", async () => {
      const { item: updated, followUp } = await api<{
        item: ItemWithImages;
        followUp: { ended: string[]; updated: string[]; reminders: string[] };
      }>(`/api/items/${item.id}/let-go`, jsonBody(letGoForm));
      onChanged(updated);
      setSaleNotice(
        [
          followUp.ended.length ? `Ended your ${followUp.ended.join(" and ")} listing.` : "",
          followUp.reminders.length ? `Don't forget: ${followUp.reminders.join("; ")}.` : "",
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
      setMode("view");
    });

  const recheck = () =>
    run("recheck", async () => {
      const { check } = await api<{ check: BuyCheck }>(
        "/api/buy-check",
        jsonBody({
          product: {
            name: item.name,
            brand: item.brand,
            model: item.model,
            category: item.category,
            description: item.description,
            msrp: item.msrp,
            price: item.estimatedValue,
          },
        }),
      );
      onChanged(await api<ItemWithImages>(`/api/items/${item.id}`, jsonBody({ buyCheck: check }, "PATCH")));
    });

  const letGo = () =>
    confirm(`Let "${item.name}" go? It will be removed from your wishlist.`) &&
    run("delete", async () => {
      await api(`/api/items/${item.id}`, { method: "DELETE" });
      onDeleted(item.id);
    });

  const refresh = async () => onChanged(await api<ItemWithImages>(`/api/items/${item.id}`));

  const reprice = () =>
    run("reprice", async () => {
      const res = await api<{ estimate: ValueEstimate; item: ItemWithImages }>(`/api/items/${item.id}/reprice`, { method: "POST" });
      setEstimate(res.estimate);
      onChanged(res.item);
    });

  const uploadPhoto = (file: File) =>
    run("photo", async () => {
      const form = new FormData();
      form.set("file", await resizeImage(file));
      form.set("source", "upload");
      const added = await api<{ id: number }>(`/api/items/${item.id}/images`, { method: "POST", body: form });
      const saved = await api<ItemWithImages>(`/api/items/${item.id}`);
      onChanged(saved);
      // Images are listed cover-first, so a new photo that became the cover isn't at the end.
      setImageIndex(Math.max(0, saved.images.findIndex((img) => img.id === added.id)));
    });

  const enhancePhoto = (imageId: number, method: "cutout" | "studio", backdrop: "white" | "grey" | "lifestyle") =>
    run(`enhance:${method}`, async () => {
      const added = await api<{ id: number }>(
        `/api/items/${item.id}/images/enhance`,
        jsonBody({ imageId, method, backdrop }),
      );
      const saved = await api<ItemWithImages>(`/api/items/${item.id}`);
      onChanged(saved);
      setEnhanceOpen(false);
      setImageIndex(Math.max(0, saved.images.findIndex((img) => img.id === added.id)));
    });

  const onPhotoPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void uploadPhoto(file);
  };

  const image = item.images[Math.min(imageIndex, item.images.length - 1)];
  const value = item.estimatedValue ?? item.msrp ?? item.purchasePrice;
  const gain = item.purchasePrice != null && value != null ? (value - item.purchasePrice) * item.quantity : null;
  const soldProfit =
    item.soldPrice != null && item.purchasePrice != null ? (item.soldPrice - item.purchasePrice) * item.quantity : null;

  const photos = (
    <div className="flex flex-col gap-2">
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-surface-2">
        {image ? (
          <img src={`/api/images/${image.path}`} alt={item.name} className="size-full object-contain" />
        ) : (
          <div className="flex size-full divide-x divide-border">
            <button
              onClick={() => cameraInput.current?.click()}
              className="flex flex-1 flex-col items-center justify-center gap-2 text-muted hover:bg-surface"
            >
              <Camera size={28} />
              <span className="text-sm">Take a photo</span>
            </button>
            <button
              onClick={() => photoInput.current?.click()}
              className="flex flex-1 flex-col items-center justify-center gap-2 text-muted hover:bg-surface"
            >
              <ImagePlus size={28} />
              <span className="text-sm">Choose a photo</span>
            </button>
          </div>
        )}
        {busy === "photo" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <Spinner className="size-6 text-white" />
          </div>
        )}
        {busy?.startsWith("enhance:") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40 text-sm text-white">
            <Spinner className="size-6 text-white" />
            {busy === "enhance:cutout" ? "Removing the background…" : "Making it look professional…"}
          </div>
        )}
      </div>
      {item.images.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {item.images.map((img, i) => (
            <button
              key={img.id}
              onClick={() => setImageIndex(i)}
              className={cn(
                "relative size-14 shrink-0 overflow-hidden rounded-lg border-2",
                img.id === image?.id ? "border-accent" : "border-transparent",
              )}
            >
              <img src={`/api/images/${img.path}`} alt="" className="size-full object-cover" />
              {img.isPrimary && (
                <span className="absolute bottom-0.5 left-0.5 rounded-full bg-black/60 p-0.5 text-white">
                  <Star size={9} fill="currentColor" />
                </span>
              )}
            </button>
          ))}
          <button
            onClick={() => cameraInput.current?.click()}
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted"
            aria-label="Take photo"
          >
            <Camera size={18} />
          </button>
          <button
            onClick={() => photoInput.current?.click()}
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted"
            aria-label="Choose photo"
          >
            <ImagePlus size={18} />
          </button>
          {image && (
            <div className="ml-auto flex gap-1">
              <Button
                size="sm"
                variant={enhanceOpen ? "secondary" : "ghost"}
                aria-label="Make this photo look professional"
                title="Make it look professional"
                disabled={busy?.startsWith("enhance:")}
                onClick={() => setEnhanceOpen((open) => !open)}
              >
                <Sparkles size={16} />
              </Button>
              {!image.isPrimary && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Use as cover photo"
                  onClick={() =>
                    run("photo", async () => {
                      await api(`/api/items/${item.id}/images`, jsonBody({ imageId: image.id }, "PATCH"));
                      await refresh();
                    })
                  }
                >
                  <Star size={16} />
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label="Delete photo"
                onClick={() =>
                  confirm("Delete this photo?") &&
                  run("photo", async () => {
                    await api(`/api/items/${item.id}/images?imageId=${image.id}`, { method: "DELETE" });
                    setImageIndex(0);
                    await refresh();
                  })
                }
              >
                <Trash2 size={16} />
              </Button>
            </div>
          )}
        </div>
      )}
      {image && enhanceOpen && (
        <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3 text-sm">
          {(
            [
              {
                method: "cutout",
                title: "Remove background",
                note: "Your exact photo, cut out and placed on a plain backdrop. Best for listings.",
                backdrops: [
                  ["white", "White"],
                  ["grey", "Grey"],
                ],
              },
              {
                method: "studio",
                title: "AI studio photo",
                note: "Gemini redraws it with studio lighting. Looks polished, but small details like text can change.",
                backdrops: [
                  ["white", "White"],
                  ["grey", "Grey"],
                  ["lifestyle", "Lifestyle"],
                ],
              },
            ] as const
          ).map((option) => (
            <div key={option.method} className="flex flex-col gap-1.5">
              <p className="font-medium">{option.title}</p>
              <p className="text-muted">{option.note}</p>
              <div className="flex flex-wrap gap-2">
                {option.backdrops.map(([backdrop, label]) => (
                  <Button
                    key={backdrop}
                    size="sm"
                    variant="primary"
                    disabled={busy?.startsWith("enhance:")}
                    onClick={() => enhancePhoto(image.id, option.method, backdrop)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted">Either way, a new copy is added and your original photo stays.</p>
        </div>
      )}
    </div>
  );

  const footer =
    mode === "edit" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setMode("view")}>
          Cancel
        </Button>
        <Button variant="primary" className="flex-[2]" disabled={busy === "save"} onClick={() => values && patch(toPayload(values))}>
          {busy === "save" && <Spinner />} Save changes
        </Button>
      </div>
    ) : mode === "list" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setMode("view")}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="flex-[2]"
          disabled={busy === "save"}
          onClick={() => patch({ status: "for_sale", askingPrice: askingPrice || null })}
        >
          List for sale
        </Button>
      </div>
    ) : mode === "letGo" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setMode("view")}>
          Cancel
        </Button>
        <Button variant="primary" className="flex-[2]" disabled={busy === "save"} onClick={letGoOf}>
          {busy === "save" ? <Spinner /> : <Feather size={16} />} Let it go
        </Button>
      </div>
    ) : mode === "bought" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setMode("view")}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="flex-[2]"
          disabled={busy === "save"}
          onClick={() =>
            patch({ status: "owned", purchasePrice: bought.price || null, purchaseDate: bought.date || null, considerUntil: null })
          }
        >
          <Check size={16} /> Move to owned
        </Button>
      </div>
    ) : item.status === "considering" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={letGo} disabled={busy === "delete"}>
          <HeartOff size={16} /> Let it go
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          onClick={() => {
            setBought({ price: String(item.estimatedValue ?? item.msrp ?? ""), date: new Date().toLocaleDateString("en-CA") });
            setMode("bought");
          }}
        >
          <Check size={16} /> Bought it
        </Button>
        <Button
          className="flex-none"
          aria-label="Edit"
          onClick={() => {
            setValues(valuesFromItem(item));
            setMode("edit");
          }}
        >
          <Pencil size={16} />
        </Button>
      </div>
    ) : mode === "sell" ? (
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setMode("view")}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="flex-[2]"
          disabled={busy === "save"}
          onClick={sell}
        >
          Mark as sold
        </Button>
      </div>
    ) : (
      <div className="flex flex-wrap gap-2">
        {item.status === "owned" && (
          <Button variant="primary" className="flex-1" onClick={() => setListingOpen(true)}>
            <Tag size={16} /> Sell this
          </Button>
        )}
        {item.status === "for_sale" && (
          <Button className="flex-1" onClick={() => setListingOpen(true)}>
            <Store size={16} /> Listings
          </Button>
        )}
        {item.status === "for_sale" && (
          <Button
            variant="primary"
            className="flex-1"
            onClick={() => {
              setSale({
                quantity: String(item.quantity),
                price: String(item.askingPrice ?? ""),
                date: new Date().toLocaleDateString("en-CA"),
                platform: "",
              });
              setMode("sell");
            }}
          >
            <BadgeDollarSign size={16} /> Mark sold
          </Button>
        )}
        {(item.status === "owned" || item.status === "for_sale") && (
          <Button
            className="flex-1"
            onClick={() => {
              setLetGoForm({ method: "", date: new Date().toLocaleDateString("en-CA"), reason: "", gratitude: "" });
              setMode("letGo");
            }}
          >
            <Feather size={16} /> Let it go
          </Button>
        )}
        {item.status !== "owned" && (
          <Button className="flex-1" onClick={() => patch({ status: "owned" })}>
            <Undo2 size={16} /> Back to owned
          </Button>
        )}
        <Button
          className="flex-1"
          onClick={() => {
            setValues(valuesFromItem(item));
            setMode("edit");
          }}
        >
          <Pencil size={16} /> Edit
        </Button>
      </div>
    );

  return (
    <Sheet open onClose={onClose} title={item.name} footer={footer}>
      <input ref={photoInput} type="file" accept="image/*" className="hidden" onChange={onPhotoPicked} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPhotoPicked} />
      <div className="flex flex-col gap-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        {saleNotice && mode === "view" && (
          <p className="rounded-xl bg-warn/10 px-3 py-2 text-sm text-warn">{saleNotice}</p>
        )}

        {mode === "edit" && values && (
          <>
            {photos}
            <ItemForm values={values} onChange={setValues} status={item.status} taxonomy={taxonomy} />
          </>
        )}

        {mode === "list" && (
          <Field label={item.quantity > 1 ? `Asking price (each, ×${item.quantity})` : "Asking price"}>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={askingPrice}
              onChange={(e) => setAskingPrice(e.target.value)}
              autoFocus
            />
          </Field>
        )}

        {mode === "bought" && (
          <div className="flex flex-col gap-3">
            {item.considerUntil && daysUntil(item.considerUntil) > 0 && (
              <p className="rounded-xl bg-warn/10 px-3 py-2 text-sm text-warn">
                You gave yourself until {new Date(`${item.considerUntil}T00:00`).toLocaleDateString()} to decide (
                {waitLabel(item.considerUntil)}). If it still feels right, go ahead.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={item.quantity > 1 ? "Price paid (each)" : "Price paid"}>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={bought.price}
                  onChange={(e) => setBought({ ...bought, price: e.target.value })}
                  autoFocus
                />
              </Field>
              <Field label="Date">
                <Input type="date" value={bought.date} onChange={(e) => setBought({ ...bought, date: e.target.value })} />
              </Field>
            </div>
          </div>
        )}

        {mode === "letGo" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              Letting go is part of keeping only what sparks joy. It moves to your Let go list with a log of why, so you can
              look back on it next time you shop.
            </p>
            {item.status === "for_sale" && (
              <p className="rounded-xl bg-warn/10 px-3 py-2 text-sm text-warn">
                It&apos;s listed for sale: an eBay listing is ended for you, and you&apos;ll be reminded to take down the others.
              </p>
            )}
            <div className="flex flex-col gap-1.5" role="group" aria-label="How?">
              <span className="text-xs font-medium text-muted">How?</span>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {LET_GO_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={letGoForm.method === m}
                      onClick={() => setLetGoForm({ ...letGoForm, method: letGoForm.method === m ? "" : m })}
                      className={cn(
                        "rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
                        letGoForm.method === m ? "bg-foreground text-surface" : "bg-surface-2 text-muted hover:text-foreground",
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <Input
                  value={letGoForm.method}
                  onChange={(e) => setLetGoForm({ ...letGoForm, method: e.target.value })}
                  placeholder="Or say how, e.g. Gave to my sister"
                  aria-label="How you let it go"
                  maxLength={200}
                />
              </div>
            </div>
            <Field label="When">
              <Input
                type="date"
                value={letGoForm.date}
                max={new Date().toLocaleDateString("en-CA")}
                onChange={(e) => setLetGoForm({ ...letGoForm, date: e.target.value })}
              />
            </Field>
            <Field label="Why are you letting it go?">
              <Textarea
                rows={3}
                value={letGoForm.reason}
                onChange={(e) => setLetGoForm({ ...letGoForm, reason: e.target.value })}
                placeholder="It never fit right, I reach for my other one, it doesn't spark joy anymore…"
                maxLength={5000}
                autoFocus
              />
            </Field>
            <Field label="Thank it (optional)">
              <Textarea
                rows={2}
                value={letGoForm.gratitude}
                onChange={(e) => setLetGoForm({ ...letGoForm, gratitude: e.target.value })}
                placeholder="Thanks for keeping me warm through two winters…"
                maxLength={5000}
              />
            </Field>
          </div>
        )}

        {mode === "sell" && (
          <div className="grid grid-cols-2 gap-3">
            {item.quantity > 1 && (
              <Field label={`How many sold (of ${item.quantity})`} className="col-span-2">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={item.quantity}
                  step={1}
                  value={sale.quantity}
                  onChange={(e) => setSale({ ...sale, quantity: e.target.value })}
                />
              </Field>
            )}
            <Field label={item.quantity > 1 ? "Sold for (each)" : "Sold for"}>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={sale.price}
                onChange={(e) => setSale({ ...sale, price: e.target.value })}
                autoFocus
              />
            </Field>
            <Field label="Date">
              <Input type="date" value={sale.date} onChange={(e) => setSale({ ...sale, date: e.target.value })} />
            </Field>
            <Field label="Sold on" className="col-span-2">
              <Input
                value={sale.platform}
                onChange={(e) => setSale({ ...sale, platform: e.target.value })}
                placeholder="eBay, Facebook Marketplace…"
              />
            </Field>
          </div>
        )}

        {mode === "view" && (
          <>
            {photos}

            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={item.status} />
              {[item.brand, item.model, item.category, item.subcategory].filter(Boolean).map((t) => (
                <span key={t} className="text-sm text-muted">
                  {t}
                </span>
              ))}
            </div>

            {(item.status === "owned" || item.status === "for_sale") && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-muted">Does it spark joy?</p>
                <JoyPicker value={item.joy} disabled={busy === "save"} onChange={(joy) => patch({ joy })} />
              </div>
            )}

            {item.status === "let_go" && (
              <p className="flex items-center gap-2 rounded-2xl bg-surface-2 px-3.5 py-3 text-sm">
                <Feather size={16} className="shrink-0 text-accent" />
                <span>
                  {item.letGoMethod || "Let go"}
                  {item.letGoDate && (
                    <span className="text-muted"> · {new Date(`${item.letGoDate}T00:00`).toLocaleDateString()}</span>
                  )}
                </span>
              </p>
            )}
            {item.status === "let_go" && <JoyJournal itemId={item.id} variant="letGo" />}

            {item.status !== "considering" && <JoyJournal itemId={item.id} />}

            {item.status === "considering" && (
              <div className="flex flex-col gap-3 rounded-2xl border border-border p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {waitLabel(item.considerUntil)}
                    {item.considerUntil && daysUntil(item.considerUntil) > 0 && (
                      <span className="font-normal text-muted">
                        {" "}
                        · until {new Date(`${item.considerUntil}T00:00`).toLocaleDateString()}
                      </span>
                    )}
                  </p>
                  <Button size="sm" onClick={recheck} disabled={busy === "recheck"}>
                    {busy === "recheck" ? <Spinner /> : <RefreshCw size={15} />}
                    {busy === "recheck" ? "Checking…" : item.buyCheck ? "Check again" : "Check it"}
                  </Button>
                </div>
                {item.buyCheck ? (
                  <VerdictView check={item.buyCheck} items={allItems} onOpenItem={onOpenItem} />
                ) : (
                  <p className="text-sm text-muted">Compare it with what you own before you decide.</p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {item.status === "let_go" ? null : item.status === "sold" ? (
                <>
                  <Stat
                    label="Sold for"
                    value={money(item.soldPrice == null ? null : item.soldPrice * item.quantity)}
                    work={item.soldPrice == null ? null : item.soldPrice * item.quantity}
                    sub={item.quantity > 1 ? `${item.quantity} × ${money(item.soldPrice)}` : undefined}
                  />
                  <Stat
                    label="Profit"
                    value={soldProfit == null ? "—" : signedMoney(soldProfit)}
                    tone={soldProfit == null ? undefined : soldProfit >= 0 ? "good" : "bad"}
                  />
                </>
              ) : (
                <>
                  <Stat
                    label={item.status === "considering" ? "Price" : item.estimatedValue != null ? "Estimated value" : "Value (from MSRP/cost)"}
                    value={money(value == null ? null : value * item.quantity)}
                    work={value == null ? null : value * item.quantity}
                    sub={item.quantity > 1 ? `${item.quantity} × ${money(value)}` : undefined}
                  />
                  {item.status === "considering" ? (
                    <Stat label="Wishlist" value={waitLabel(item.considerUntil)} />
                  ) : item.status === "for_sale" ? (
                    <Stat
                      label="Asking"
                      value={money(item.askingPrice == null ? null : item.askingPrice * item.quantity)}
                      work={item.askingPrice == null ? null : item.askingPrice * item.quantity}
                      sub={item.quantity > 1 ? `${item.quantity} × ${money(item.askingPrice)}` : undefined}
                    />
                  ) : (
                    <Stat
                      label="Gain vs. cost"
                      value={gain == null ? "—" : signedMoney(gain)}
                      tone={gain == null ? undefined : gain >= 0 ? "good" : "bad"}
                    />
                  )}
                </>
              )}
              {item.status !== "considering" && (
                <Stat
                  label={item.quantity > 1 ? "Paid (each)" : "Paid"}
                  value={money(item.purchasePrice)}
                  work={item.purchasePrice}
                  sub={item.purchaseDate ?? undefined}
                />
              )}
              <Stat label={item.quantity > 1 ? "MSRP (each)" : "MSRP"} value={money(item.msrp)} />
            </div>

            {item.status !== "sold" && item.status !== "let_go" && (
              <div className="flex flex-col gap-2 rounded-2xl border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-muted">
                    {item.valueUpdatedAt
                      ? `Value updated ${new Date(item.valueUpdatedAt).toLocaleDateString()}`
                      : "No market estimate yet"}
                  </p>
                  <Button size="sm" onClick={reprice} disabled={busy === "reprice"}>
                    {busy === "reprice" ? <Spinner /> : <RefreshCw size={15} />}
                    {busy === "reprice" ? "Searching…" : "Estimate value"}
                  </Button>
                </div>
                {estimate && (
                  <div className="text-sm">
                    <p>
                      <span className="font-medium">{money(estimate.estimatedValue)}</span>
                      {estimate.low != null && estimate.high != null && (
                        <span className="text-muted">
                          {" "}
                          (range {money(estimate.low)}–{money(estimate.high)})
                        </span>
                      )}
                    </p>
                    <p className="text-muted">{estimate.reasoning}</p>
                    {estimate.sources.length > 0 && (
                      <p className="mt-1 text-xs text-muted">
                        {estimate.sources.slice(0, 4).map((s, i) => (
                          <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="underline">
                            {i > 0 && " · "}
                            {s.title.slice(0, 40)}
                          </a>
                        ))}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              {(
                [
                  ["Condition", item.condition],
                  ["Quantity", String(item.quantity)],
                  ["Location", item.location],
                  ["Barcode", item.upc],
                  ["Listed", item.listedAt ? new Date(item.listedAt).toLocaleDateString() : null],
                  ["Sold", item.status === "sold" ? [item.soldDate, item.soldPlatform].filter(Boolean).join(" · ") || null : null],
                ] as const
              )
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
            </dl>
            {item.description && <p className="text-sm leading-relaxed">{item.description}</p>}
            {item.notes && <p className="whitespace-pre-wrap rounded-xl bg-surface-2 p-3 text-sm">{item.notes}</p>}

            <Button
              variant="danger"
              size="sm"
              className="self-start"
              onClick={() =>
                confirm(`Delete "${item.name}" and its photos? This can't be undone.`) &&
                run("delete", async () => {
                  await api(`/api/items/${item.id}`, { method: "DELETE" });
                  onDeleted(item.id);
                })
              }
            >
              <Trash2 size={15} /> Delete item
            </Button>
          </>
        )}
      </div>
      {listingOpen && (
        <ListingSheet
          item={item}
          ebayJustConnected={ebayJustConnected}
          onClose={() => setListingOpen(false)}
          onItemChanged={() => void refresh()}
          onMarkForSale={() => {
            setListingOpen(false);
            setAskingPrice(String(item.askingPrice ?? item.estimatedValue ?? ""));
            setMode("list");
          }}
          onRecordSale={(s) => {
            setListingOpen(false);
            setSale({
              quantity: String(Math.min(s.quantity ?? item.quantity, item.quantity)),
              price: String(s.price ?? item.askingPrice ?? ""),
              date: new Date().toLocaleDateString("en-CA"),
              platform: s.platform,
            });
            setMode("sell");
          }}
        />
      )}
    </Sheet>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
  work,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "good" | "bad";
  /** A price to also show as time worked, when that's turned on. */
  work?: number | null;
}) {
  return (
    <div className="rounded-2xl bg-surface-2 px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("tabular text-lg font-semibold", tone === "good" && "text-good", tone === "bad" && "text-bad")}>{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
      <TimeWorked price={work} className="mt-0.5" />
    </div>
  );
}
