import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { describeMeasurements, hasAnyMeasurement } from "@/lib/measurements";
import { getMeasurements } from "@/lib/settings";
import type { SizeAdvice } from "@/lib/size-advice-schema";
import { WEB_FETCH_TOOL } from "./client";
import { researchAndRecord } from "./identify";

export class NoMeasurementsError extends Error {
  constructor() {
    super("Add your measurements first (My sizes), so I can compare them with the size chart.");
  }
}

/** The garment or shoe to size. Only name is required; a product link lets Claude read the seller's own chart. */
export const sizeInputSchema = z.object({
  name: z.string().trim().min(1).max(300),
  brand: z.string().trim().max(200).nullish(),
  model: z.string().trim().max(200).nullish(),
  category: z.string().trim().max(200).nullish(),
  description: z.string().max(2000).nullish(),
  url: z.url().max(2000).nullish(),
  /** Sizes the user can see offered, if they know them, e.g. "S, M, L, XL". */
  sizesOffered: z.string().trim().max(300).nullish(),
});
export type SizeInput = z.infer<typeof sizeInputSchema>;

const sourcesSchema = {
  type: "array",
  items: {
    type: "object",
    properties: { title: { type: "string" }, url: { type: "string" } },
    required: ["title", "url"],
    additionalProperties: false,
  },
} as const;

const nullableString = { type: ["string", "null"] } as const;

const RECORD_TOOL: BetaTool = {
  name: "record_size",
  description: "Record your size recommendation. Call this exactly once, after reading the size chart.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      applicable: {
        type: "boolean",
        description: "True if the product comes in body sizes (clothing, shoes, belts, gloves, hats, rings, watch straps...); false otherwise",
      },
      recommendedSize: { ...nullableString, description: "The size label exactly as the seller writes it, e.g. \"M\", \"32W x 32L\", \"US 10.5\", \"EU 44\"" },
      alternativeSize: { ...nullableString, description: "The next-best size and when to choose it belongs in summary; null if there's no sensible alternative" },
      summary: {
        type: "string",
        description: "1-2 plain sentences: why this size, how it will fit (e.g. roomy in the chest, sleeves a touch long), and when to pick the alternative",
      },
      chartType: {
        type: "string",
        enum: ["body", "garment", "none"],
        description: "body: the chart lists the wearer's measurements. garment: it lists the item's own flat or circumference measurements. none: you found no chart",
      },
      comparison: {
        type: "array",
        description: "For the recommended size, the measurements that decided it (most important first). Empty if there was no chart",
        items: {
          type: "object",
          properties: {
            measurement: { type: "string", description: "e.g. Chest, Waist, Foot length" },
            yours: { type: "string", description: "The user's value with unit, in the chart's unit system" },
            chart: { type: "string", description: "The chart's value or range for the recommended size, with unit" },
            fit: { type: "string", description: "Short verdict, e.g. \"fits\", \"1 in of ease\", \"slightly tight\", \"long\"" },
          },
          required: ["measurement", "yours", "chart", "fit"],
          additionalProperties: false,
        },
      },
      missing: {
        type: "array",
        items: { type: "string" },
        description: "Measurements the user hasn't saved that this chart needs (e.g. \"Inseam\"). Empty if none",
      },
      confidence: {
        type: "string",
        enum: ["high", "medium", "low"],
        description: "high: the seller's own chart for this exact product, and their key measurements fall clearly in one size. low: no chart found, or key measurements missing",
      },
      sources: { ...sourcesSchema, description: "The page(s) the size chart came from" },
    },
    required: ["applicable", "recommendedSize", "alternativeSize", "summary", "chartType", "comparison", "missing", "confidence", "sources"],
    additionalProperties: false,
  },
};

const recordSchema = z.object({
  applicable: z.boolean(),
  recommendedSize: z.string().nullable(),
  alternativeSize: z.string().nullable(),
  summary: z.string(),
  chartType: z.enum(["body", "garment", "none"]),
  comparison: z.array(z.object({ measurement: z.string(), yours: z.string(), chart: z.string(), fit: z.string() })),
  missing: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
});

const SYSTEM = `You are a careful fit specialist. Given someone's body measurements and a piece of clothing or footwear they're thinking of buying, you find the size that will fit them best.

How to work:
1. Find the size chart for this exact product. If you have a product link, fetch that page first with web_fetch: sellers often have a "Size guide" or "Size chart" link or section, so fetch that too if the chart isn't on the page. Otherwise use web_search to find the seller's or brand's own size chart for this product line and fit (e.g. the brand's men's tops chart, or the chart for that specific jeans fit). Prefer, in order: the product's own chart, the brand's chart for that category and fit, the brand's general chart. Never use a generic chart from an unrelated site when the brand's own exists, and never invent chart values.
2. Work out whether the chart lists BODY measurements (what the wearer measures) or GARMENT measurements (the item laid flat, or its circumference). Garment measurements need ease: for a regular fit, a garment's chest should be roughly 4-6 in (10-15 cm) more than the body chest, about 2-4 in (5-10 cm) for slim fits and 6-8 in (15-20 cm) or more for relaxed or oversized fits. A flat ("pit to pit") measurement is half the circumference. For trousers, waist ease is small (0-1 in / 0-3 cm), and inseam is compared directly.
3. Compare the measurements that matter for this kind of item: tops and jackets mainly chest, then shoulders and sleeve (and length if given); shirts with collar sizes use neck and sleeve; trousers and jeans waist, hips and inseam; dresses bust/chest, waist and hips; shoes foot length first, then the usual size and brand conversion. Height and weight help when the chart uses them.
4. Choose the size where the most important measurement fits and nothing important is too small. If they're between sizes, use their preferred fit and the garment's fit (slim, regular, oversized) and fabric (stretch or not) to decide, and give the other as the alternative. Sizes they wear in other brands are a useful cross-check, not a replacement for the chart.
5. Write the user's values in the chart's unit system.
6. If you were given a product link but couldn't read its size chart (some shops load it with scripts), say so briefly in summary and name where your chart came from instead.

If the product doesn't come in body sizes, set applicable to false and keep the rest empty. If you can't find any chart, say so in summary, set chartType "none" and confidence "low", and only suggest a size if their usual sizes in a comparable brand make it a reasonable guess.

When you're done, call record_size once.`;

/** Recommends a size for a garment or shoe from the seller's size chart and the user's saved measurements. */
export async function recommendSize(input: SizeInput): Promise<SizeAdvice> {
  const measurements = await getMeasurements();
  if (!hasAnyMeasurement(measurements)) throw new NoMeasurementsError();

  const product = Object.fromEntries(Object.entries(input).filter(([, v]) => v != null && v !== ""));
  const raw = await researchAndRecord(
    [
      {
        type: "text",
        text: `The item:
${JSON.stringify(product)}

Their measurements:
${describeMeasurements(measurements)}`,
      },
    ],
    RECORD_TOOL,
    SYSTEM,
    [WEB_FETCH_TOOL],
  );
  const r = recordSchema.parse(raw);
  return {
    ...r,
    recommendedSize: r.applicable ? r.recommendedSize : null,
    alternativeSize: r.applicable ? r.alternativeSize : null,
    comparison: r.applicable ? r.comparison.slice(0, 8) : [],
    checkedAt: new Date().toISOString(),
  };
}
