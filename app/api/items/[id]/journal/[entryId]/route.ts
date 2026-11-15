import type { NextRequest } from "next/server";
import { jsonError, parseId, validationError } from "@/lib/api";
import { deleteJournalEntry, journalPatchSchema, updateJournalEntry } from "@/lib/journal";

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/items/[id]/journal/[entryId]">) {
  const params = await ctx.params;
  const id = parseId(params.id);
  const entryId = parseId(params.entryId);
  if (!id || !entryId) return jsonError("Entry not found", 404);
  const parsed = journalPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const row = await updateJournalEntry(id, entryId, parsed.data);
  return row ? Response.json(row) : jsonError("Entry not found", 404);
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/items/[id]/journal/[entryId]">) {
  const params = await ctx.params;
  const id = parseId(params.id);
  const entryId = parseId(params.entryId);
  if (!id || !entryId || !(await deleteJournalEntry(id, entryId))) return jsonError("Entry not found", 404);
  return new Response(null, { status: 204 });
}
