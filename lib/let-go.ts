import "server-only";
import { z } from "zod";
import { addJournalEntry } from "@/lib/journal";
import { getItem, updateItem } from "@/lib/items";
import { afterSale, type SaleFollowUp } from "@/lib/listings";

export const letGoSchema = z.object({
  /** How it went, e.g. "Donated", "Gave to Sam". */
  method: z.string().trim().max(200).nullish().transform((v) => v || null),
  /** Defaults to today. */
  date: z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v == null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use YYYY-MM-DD"),
  /** Why the user is letting it go; saved as the first entry of its letting-go log. */
  reason: z.string().trim().max(5000).nullish().transform((v) => v || null),
  /** A thank-you to the item, as KonMari suggests; also saved to the log. */
  gratitude: z.string().trim().max(5000).nullish().transform((v) => v || null),
});

/**
 * Moves an item to "let go", writes the reason and thank-you to its letting-go log, and
 * takes down its live listings (as after a sale: eBay is ended, the others need doing by hand).
 */
export async function letGoOfItem(id: number, input: z.infer<typeof letGoSchema>): Promise<{ followUp: SaleFollowUp } | null> {
  const existing = await getItem(id);
  if (!existing) return null;
  const updated = await updateItem(id, { status: "let_go", letGoMethod: input.method, letGoDate: input.date });
  const entryDate = updated?.letGoDate ?? null;
  if (input.reason) await addJournalEntry(id, { kind: "reason", text: input.reason, entryDate });
  if (input.gratitude) await addJournalEntry(id, { kind: "gratitude", text: input.gratitude, entryDate });
  const followUp =
    existing.status === "for_sale" ? await afterSale(id, null, null) : { ended: [], updated: [], reminders: [] };
  return { followUp };
}
