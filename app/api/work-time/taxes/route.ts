import type { NextRequest } from "next/server";
import { jsonError, validationError } from "@/lib/api";
import { describeAiError } from "@/lib/ai/client";
import { estimateTaxes, taxInputSchema } from "@/lib/ai/taxes";

export const maxDuration = 180;

/** Estimates the taxes on an income in a location with Claude + web search. Doesn't save anything. */
export async function POST(req: NextRequest) {
  const parsed = taxInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    return Response.json({ estimate: await estimateTaxes(parsed.data) });
  } catch (err) {
    const { message, status } = describeAiError(err);
    return jsonError(message, status);
  }
}
