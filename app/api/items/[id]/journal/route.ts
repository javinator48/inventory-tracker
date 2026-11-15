import type { NextRequest } from "next/server";
import { jsonError, parseId, validationError } from "@/lib/api";
import { getItem } from "@/lib/items";
import { addJournalEntry, journalInputSchema, listJournal } from "@/lib/journal";

/** The item's joy journal, newest first. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/journal">) {
  const id = parseId((await ctx.params).id);
  if (!id || !(await getItem(id))) return jsonError("Item not found", 404);
  return Response.json({ entries: await listJournal(id) });
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/items/[id]/journal">) {
  const id = parseId((await ctx.params).id);
  if (!id || !(await getItem(id))) return jsonError("Item not found", 404);
  const parsed = journalInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  return Response.json(await addJournalEntry(id, parsed.data), { status: 201 });
}
