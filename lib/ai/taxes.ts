import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { FILING_STATUSES, type FilingStatus, type TaxEstimate } from "@/lib/work-time";
import { researchAndRecord } from "./identify";

export const taxInputSchema = z.object({
  yearlyIncome: z.number().positive().max(1_000_000_000),
  location: z.string().trim().min(2).max(200),
  filingStatus: z.enum(FILING_STATUSES.map((f) => f.id) as [FilingStatus, ...FilingStatus[]]).default("single"),
});
export type TaxInput = z.infer<typeof taxInputSchema>;

const amount = (description: string) => ({ type: "number", description });

const RECORD_TAXES_TOOL: BetaTool = {
  name: "record_taxes",
  description: "Record the yearly income tax estimate. Call this exactly once, after researching.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      taxYear: { type: "integer", description: "The tax year whose rates you used" },
      federal: amount("Federal (or national) income tax, in dollars per year"),
      state: amount("State, province or regional income tax, in dollars per year; 0 if none"),
      local: amount("City, county or school-district income tax, in dollars per year; 0 if none"),
      payroll: amount("Employee payroll taxes: Social Security, Medicare, state disability insurance (or the local equivalents), in dollars per year"),
      notes: {
        type: "string",
        description: "Two or three short sentences: the assumptions (deductions, credits), and anything that would change it a lot",
      },
      sources: {
        type: "array",
        items: {
          type: "object",
          properties: { title: { type: "string" }, url: { type: "string" } },
          required: ["title", "url"],
          additionalProperties: false,
        },
      },
    },
    required: ["taxYear", "federal", "state", "local", "payroll", "notes", "sources"],
    additionalProperties: false,
  },
};

const recordSchema = z.object({
  taxYear: z.number().int(),
  federal: z.number().min(0),
  state: z.number().min(0),
  local: z.number().min(0),
  payroll: z.number().min(0),
  notes: z.string(),
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
});

const SYSTEM = `You estimate the yearly taxes an employee pays on their wages, to work out their take-home pay.
Use web search to find the current year's official brackets, standard deductions and payroll tax rates for the place given (for the US: federal, state, and any city or county income tax). Prefer government sources (irs.gov, state revenue departments) and reputable tax calculators.
Assume W-2 wages are their only income, the standard deduction, no credits, and no pre-tax retirement or health contributions, unless they say otherwise.
Amounts are yearly, in US dollars, rounded to whole dollars. Work each tax out from the brackets; don't guess a round rate.`;

const round = (n: number) => Math.round(n);

/** Researches the taxes on an income in a location and returns the breakdown and effective rate. */
export async function estimateTaxes(input: TaxInput): Promise<TaxEstimate> {
  const status = FILING_STATUSES.find((f) => f.id === input.filingStatus)?.label ?? input.filingStatus;
  const raw = await researchAndRecord(
    [
      {
        type: "text",
        text: `Estimate the yearly taxes on this income.

Yearly wages before tax: $${input.yearlyIncome.toLocaleString("en-US")}
Where they live and work: ${input.location}
Filing status: ${status}
Today: ${new Date().toISOString().slice(0, 10)}`,
      },
    ],
    RECORD_TAXES_TOOL,
    SYSTEM,
  );
  const r = recordSchema.parse(raw);
  const federal = round(r.federal);
  const state = round(r.state);
  const local = round(r.local);
  const payroll = round(r.payroll);
  const total = Math.min(federal + state + local + payroll, input.yearlyIncome);
  return {
    yearlyIncome: input.yearlyIncome,
    location: input.location,
    filingStatus: input.filingStatus,
    taxYear: r.taxYear,
    federal,
    state,
    local,
    payroll,
    total,
    effectiveRate: Math.round((total / input.yearlyIncome) * 1000) / 10,
    notes: r.notes.slice(0, 2000),
    sources: r.sources.slice(0, 20).map((s) => ({ title: s.title.slice(0, 500), url: s.url.slice(0, 2000) })),
  };
}
