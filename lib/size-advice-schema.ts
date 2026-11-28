import { z } from "zod";

// The result of a size check: which size of a garment or shoe best fits the user's measurements.
// Shared by the sizing AI, the API, saved "before you buy" checks and the UI.

export const sizeAdviceSchema = z.object({
  /** False when the product doesn't come in body sizes (then the rest is empty). */
  applicable: z.boolean(),
  recommendedSize: z.string().nullable(),
  /** The next-best size, e.g. for a looser fit or if they're between sizes. */
  alternativeSize: z.string().nullable(),
  /** One or two sentences: why this size, and how it will fit. */
  summary: z.string(),
  /** Whether the chart lists body measurements or measurements of the garment itself. */
  chartType: z.enum(["body", "garment", "none"]),
  /** The user's measurements next to the recommended size's chart values. */
  comparison: z.array(z.object({ measurement: z.string(), yours: z.string(), chart: z.string(), fit: z.string() })),
  /** Measurements they haven't saved that would make the advice more reliable. */
  missing: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  /** Where the size chart came from. */
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
  checkedAt: z.string(),
});

export type SizeAdvice = z.infer<typeof sizeAdviceSchema>;
