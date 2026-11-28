import { z } from "zod";

// "Time worked": shows a price as the hours and minutes of work it costs, from the user's yearly
// income. Shared by the server and the UI.

export const FILING_STATUSES = [
  { id: "single", label: "Single" },
  { id: "married_joint", label: "Married, filing jointly" },
  { id: "married_separate", label: "Married, filing separately" },
  { id: "head_of_household", label: "Head of household" },
] as const;
export type FilingStatus = (typeof FILING_STATUSES)[number]["id"];

const money = z.number().min(0).max(1_000_000_000);

/** Claude's breakdown of the taxes on an income in a location. Amounts are yearly, in dollars. */
export const taxEstimateSchema = z.object({
  /** The income and place it was worked out for, to tell when it's out of date. */
  yearlyIncome: money,
  location: z.string().max(200),
  filingStatus: z.string().max(40),
  taxYear: z.number().int(),
  federal: money,
  state: money,
  local: money,
  /** Social Security and Medicare, or the local equivalent outside the US. */
  payroll: money,
  total: money,
  /** total ÷ income, as a percentage. */
  effectiveRate: z.number().min(0).max(100),
  notes: z.string().max(2000),
  sources: z.array(z.object({ title: z.string().max(500), url: z.string().max(2000) })).max(20),
});
export type TaxEstimate = z.infer<typeof taxEstimateSchema>;

export const workTimeSchema = z.object({
  /** Show prices as time worked across the app. */
  enabled: z.boolean().default(true),
  /** Yearly income before tax, in dollars. */
  yearlyIncome: z.number().positive().max(1_000_000_000),
  hoursPerWeek: z.number().positive().max(168).default(40),
  weeksPerYear: z.number().positive().max(52).default(52),
  /** Count time from income before tax ("gross") or after it ("take_home"). */
  payBasis: z.enum(["gross", "take_home"]).default("gross"),
  /** Effective tax rate in percent, for take-home pay. */
  taxRate: z.number().min(0).max(90).nullable().default(null),
  /** Where the user lives and works, for the tax estimate, e.g. "Los Angeles, CA". */
  location: z.string().trim().max(200).nullable().default(null),
  filingStatus: z.enum(FILING_STATUSES.map((f) => f.id) as [FilingStatus, ...FilingStatus[]]).default("single"),
  /** The last estimate the tax rate came from, if any. */
  taxEstimate: taxEstimateSchema.nullable().default(null),
});

export type WorkTime = z.infer<typeof workTimeSchema>;

type IncomeFields = Pick<WorkTime, "yearlyIncome" | "hoursPerWeek" | "weeksPerYear"> &
  Partial<Pick<WorkTime, "payBasis" | "taxRate">>;

/** Yearly income the time is counted from: before tax, or after the effective tax rate. */
export function countedIncome(w: IncomeFields) {
  if (w.payBasis === "take_home" && w.taxRate != null) return w.yearlyIncome * (1 - w.taxRate / 100);
  return w.yearlyIncome;
}

/** Dollars earned per hour worked, before or after tax depending on the pay basis. */
export function hourlyRate(w: IncomeFields) {
  return countedIncome(w) / (w.hoursPerWeek * w.weeksPerYear);
}

/** Minutes in one workday (a 5-day week) and one work year, from the user's schedule. */
export function workUnits(w: Pick<WorkTime, "hoursPerWeek" | "weeksPerYear">) {
  return {
    dayMinutes: Math.max(1, Math.round((w.hoursPerWeek / 5) * 60)),
    yearMinutes: Math.max(1, Math.round(w.hoursPerWeek * w.weeksPerYear * 60)),
  };
}

/**
 * A price as time worked, in work years, workdays, hours and minutes, e.g. "1y 12d 3h 20m",
 * "2d 4h" or "<1m"; zero parts are left out. Null when there's nothing to show.
 */
export function formatWorkTime(price: number | null | undefined, w: WorkTime | null): string | null {
  if (price == null || !w || !Number.isFinite(price) || price <= 0) return null;
  const rate = hourlyRate(w);
  if (!(rate > 0)) return null;
  let rest = Math.round((price / rate) * 60);
  if (rest < 1) return "<1m";
  const { dayMinutes, yearMinutes } = workUnits(w);
  const y = Math.floor(rest / yearMinutes);
  rest -= y * yearMinutes;
  const d = Math.floor(rest / dayMinutes);
  rest -= d * dayMinutes;
  const h = Math.floor(rest / 60);
  const m = rest - h * 60;
  return [
    y && `${y.toLocaleString("en-US")}y`,
    d && `${d}d`,
    h && `${h}h`,
    m && `${m}m`,
  ]
    .filter(Boolean)
    .join(" ");
}
