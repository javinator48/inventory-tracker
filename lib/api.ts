import "server-only";
import { z } from "zod";

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

export function parseId(raw: string) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function validationError(error: z.ZodError) {
  return jsonError(error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
}

/** A JSON error response for a failed eBay or Claude call. */
export async function failure(err: unknown, what: string) {
  const { EbayError } = await import("@/lib/ebay");
  if (err instanceof EbayError) return jsonError(err.message, err.status);
  const { describeAiError } = await import("@/lib/ai/client");
  console.error(`${what} failed`, err);
  const { message, status } = describeAiError(err);
  return jsonError(message, status);
}
