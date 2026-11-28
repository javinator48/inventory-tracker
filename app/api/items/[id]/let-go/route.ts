import type { NextRequest } from "next/server";
import { jsonError, parseId, validationError } from "@/lib/api";
import { getItem } from "@/lib/items";
import { letGoOfItem, letGoSchema } from "@/lib/let-go";

/**
 * Lets go of an item: `{ method?, date?, reason?, gratitude? }`; returns `{ item, followUp }`.
 * followUp says which listings were ended, and which the user must take down themselves.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/items/[id]/let-go">) {
  const id = parseId((await ctx.params).id);
  if (!id) return jsonError("Item not found", 404);
  const parsed = letGoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const result = await letGoOfItem(id, parsed.data);
  if (!result) return jsonError("Item not found", 404);
  return Response.json({ item: await getItem(id), followUp: result.followUp });
}
