import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { items, JOURNAL_KINDS, journalEntries, type JournalEntry } from "@/db/schema";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  // Round-trips, so impossible days like 2026-02-30 are rejected.
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Not a real date");

export const journalInputSchema = z.object({
  text: z.string().trim().min(1, "Write something").max(5000),
  kind: z.enum(JOURNAL_KINDS).default("joy"),
  /** Defaults to today. */
  entryDate: isoDate.nullish(),
});
export const journalPatchSchema = z.object({
  text: journalInputSchema.shape.text.optional(),
  kind: z.enum(JOURNAL_KINDS).optional(),
  entryDate: isoDate.optional(),
});

const now = () => new Date().toISOString();
/** Today's date in the server's local timezone, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString("en-CA");

/** Newest first: by the day an entry is about, then by when it was written. */
const newestFirst = [desc(journalEntries.entryDate), desc(journalEntries.createdAt), desc(journalEntries.id)];

export async function listJournal(itemId: number): Promise<JournalEntry[]> {
  const db = await getDb();
  return db.select().from(journalEntries).where(eq(journalEntries.itemId, itemId)).orderBy(...newestFirst);
}

/** The latest few entries per item, for prompts that look at many items at once. */
export async function recentJournal(itemIds: number[], perItem = 3): Promise<Map<number, JournalEntry[]>> {
  const out = new Map<number, JournalEntry[]>();
  if (itemIds.length === 0) return out;
  const db = await getDb();
  const rows = await db.select().from(journalEntries).where(inArray(journalEntries.itemId, itemIds)).orderBy(...newestFirst);
  for (const r of rows) {
    const list = out.get(r.itemId) ?? [];
    if (list.length < perItem) list.push(r);
    out.set(r.itemId, list);
  }
  return out;
}

async function touchItem(itemId: number) {
  const db = await getDb();
  await db.update(items).set({ updatedAt: now() }).where(eq(items.id, itemId));
}

export async function addJournalEntry(itemId: number, input: z.infer<typeof journalInputSchema>) {
  const db = await getDb();
  const [row] = await db
    .insert(journalEntries)
    .values({ itemId, text: input.text, kind: input.kind, entryDate: input.entryDate || today(), createdAt: now(), updatedAt: now() })
    .returning();
  await touchItem(itemId);
  return row;
}

export async function updateJournalEntry(itemId: number, entryId: number, data: z.infer<typeof journalPatchSchema>) {
  const db = await getDb();
  const [row] = await db
    .update(journalEntries)
    .set({ ...data, updatedAt: now() })
    .where(and(eq(journalEntries.id, entryId), eq(journalEntries.itemId, itemId)))
    .returning();
  return row ?? null;
}

export async function deleteJournalEntry(itemId: number, entryId: number) {
  const db = await getDb();
  const [row] = await db
    .delete(journalEntries)
    .where(and(eq(journalEntries.id, entryId), eq(journalEntries.itemId, itemId)))
    .returning();
  return Boolean(row);
}
