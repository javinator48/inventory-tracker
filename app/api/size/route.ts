import type { NextRequest } from "next/server";
import { jsonError, validationError } from "@/lib/api";
import { describeAiError } from "@/lib/ai/client";
import { NoMeasurementsError, recommendSize, sizeInputSchema } from "@/lib/ai/sizing";

export const maxDuration = 180;

/** `{ product }` (name, optional brand/url/...) → `{ advice }`: the best size from the seller's chart for the saved measurements. */
export async function POST(req: NextRequest) {
  const parsed = sizeInputSchema.safeParse((await req.json().catch(() => null))?.product);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return Response.json({ advice: await recommendSize(parsed.data) });
  } catch (err) {
    if (err instanceof NoMeasurementsError) return jsonError(err.message, 409);
    console.error("size check failed", err);
    const { message, status } = describeAiError(err);
    return jsonError(message, status);
  }
}
