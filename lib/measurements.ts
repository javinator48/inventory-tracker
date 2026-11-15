import { z } from "zod";

// The user's body measurements, used to pick clothing and shoe sizes from a seller's size chart.
// Shared by the server and the UI. Lengths are stored in cm and weight in kg; the UI converts
// to the unit the user prefers.

export const LENGTH_UNITS = ["in", "cm"] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

export const FIT_PREFERENCES = ["slim", "regular", "relaxed"] as const;
export type FitPreference = (typeof FIT_PREFERENCES)[number];

/** The numeric measurements, in display order, with a short how-to for each. */
export const MEASUREMENT_FIELDS = [
  { key: "height", label: "Height", kind: "length", hint: "Without shoes" },
  { key: "weight", label: "Weight", kind: "weight", hint: "" },
  { key: "chest", label: "Chest", kind: "length", hint: "Around the fullest part, under the arms" },
  { key: "waist", label: "Waist", kind: "length", hint: "Where you wear your trousers" },
  { key: "hips", label: "Hips", kind: "length", hint: "Around the fullest part" },
  { key: "inseam", label: "Inseam", kind: "length", hint: "Crotch to ankle" },
  { key: "neck", label: "Neck", kind: "length", hint: "Around the base, for shirt collars" },
  { key: "sleeve", label: "Sleeve", kind: "length", hint: "Shoulder seam to wrist, arm relaxed" },
  { key: "shoulders", label: "Shoulders", kind: "length", hint: "Across the back, shoulder point to point" },
  { key: "footLength", label: "Foot length", kind: "length", hint: "Heel to longest toe, standing" },
] as const;

export type MeasurementKey = (typeof MEASUREMENT_FIELDS)[number]["key"];

const positive = z.number().positive().max(500).nullable().default(null);

export const measurementsSchema = z.object({
  /** How the user likes to enter and see lengths (weight follows: in → lb, cm → kg). */
  unit: z.enum(LENGTH_UNITS).default("in"),
  /** cm */
  height: positive,
  /** kg */
  weight: positive,
  chest: positive,
  waist: positive,
  hips: positive,
  inseam: positive,
  neck: positive,
  sleeve: positive,
  shoulders: positive,
  footLength: positive,
  /** As the user writes it, e.g. "US 10.5" or "EU 44". */
  shoeSize: z.string().trim().max(40).nullable().default(null),
  /** Sizes that fit them well in specific brands, e.g. "M in Uniqlo, 32x32 Levi's 511". */
  usualSizes: z.string().trim().max(500).nullable().default(null),
  fit: z.enum(FIT_PREFERENCES).nullable().default(null),
  /** Anything else that affects fit, e.g. "broad shoulders, long arms". */
  notes: z.string().trim().max(500).nullable().default(null),
});

export type Measurements = z.infer<typeof measurementsSchema>;

const CM_PER_IN = 2.54;
const KG_PER_LB = 0.45359237;

/** Converts a stored value (cm or kg) to the display unit, rounded for input fields. */
export function toDisplay(value: number | null, kind: "length" | "weight", unit: LengthUnit): number | null {
  if (value == null) return null;
  const v = unit === "cm" ? value : kind === "length" ? value / CM_PER_IN : value / KG_PER_LB;
  return Math.round(v * 10) / 10;
}

/** Converts a value entered in the display unit to storage units (cm or kg). */
export function fromDisplay(value: number | null, kind: "length" | "weight", unit: LengthUnit): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const v = unit === "cm" ? value : kind === "length" ? value * CM_PER_IN : value * KG_PER_LB;
  return Math.round(v * 100) / 100;
}

export const unitLabel = (kind: "length" | "weight", unit: LengthUnit) =>
  kind === "weight" ? (unit === "cm" ? "kg" : "lb") : unit;

export function hasAnyMeasurement(m: Measurements | null): m is Measurements {
  return Boolean(m && (MEASUREMENT_FIELDS.some((f) => m[f.key] != null) || m.shoeSize || m.usualSizes));
}

/** Plain-text summary for prompts, with both unit systems so any size chart can be compared directly. */
export function describeMeasurements(m: Measurements): string {
  const lines: string[] = [];
  for (const f of MEASUREMENT_FIELDS) {
    const v = m[f.key];
    if (v == null) continue;
    if (f.kind === "weight") lines.push(`${f.label}: ${toDisplay(v, "weight", "cm")} kg (${toDisplay(v, "weight", "in")} lb)`);
    else lines.push(`${f.label}: ${toDisplay(v, "length", "cm")} cm (${toDisplay(v, "length", "in")} in)`);
  }
  if (m.shoeSize) lines.push(`Usual shoe size: ${m.shoeSize}`);
  if (m.usualSizes) lines.push(`Sizes that fit them well: ${m.usualSizes}`);
  if (m.fit) lines.push(`Preferred fit: ${m.fit}`);
  if (m.notes) lines.push(`Notes: ${m.notes}`);
  return lines.join("\n");
}

const WEARABLE =
  /\b(shirts?|t-?shirts?|tees?|tops?|blouses?|polos?|hoodies?|sweat(er|shirt)s?|jumpers?|cardigans?|jackets?|coats?|blazers?|suits?|vests?|gilets?|parkas?|trousers|pants|jeans|chinos|shorts|skirts?|dress(es)?|jumpsuits?|leggings|joggers|underwear|boxers|briefs|bras?|socks|swim(suit|wear|ming trunks)|shoes?|sneakers?|trainers|boots?|loafers|sandals|heels|slippers|clogs|gloves?|belts?|hats?|caps?|beanies?|apparel|clothing|clothes|footwear|outerwear|knitwear)\b/i;

/** A quick guess whether something comes in body sizes, to decide whether to size it automatically. */
export function looksWearable(p: { name: string; category?: string | null; description?: string | null }) {
  return WEARABLE.test([p.category, p.name, p.description?.slice(0, 300)].filter(Boolean).join(" "));
}
