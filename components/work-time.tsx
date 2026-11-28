"use client";

import { Check, Clock, ExternalLink, Landmark, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, jsonBody, money } from "@/lib/client";
import {
  countedIncome,
  FILING_STATUSES,
  type FilingStatus,
  formatWorkTime,
  hourlyRate,
  type TaxEstimate,
  type WorkTime,
} from "@/lib/work-time";
import { Button, cn, ErrorNote, Field, Input, Sheet, Spinner } from "./ui";

const selectClass =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-base sm:text-sm text-foreground outline-none focus:border-accent focus:ring-2 focus:ring-accent/25";

type Ctx = { workTime: WorkTime | null; setWorkTime: (w: WorkTime | null) => void };

const WorkTimeContext = createContext<Ctx>({ workTime: null, setWorkTime: () => {} });

/** Loads the saved time-worked settings once and shares them with the whole app. */
export function WorkTimeProvider({ children }: { children: ReactNode }) {
  const [workTime, setWorkTime] = useState<WorkTime | null>(null);
  useEffect(() => {
    api<{ workTime: WorkTime | null }>("/api/work-time")
      .then((r) => setWorkTime(r.workTime))
      .catch(() => {});
  }, []);
  return <WorkTimeContext.Provider value={{ workTime, setWorkTime }}>{children}</WorkTimeContext.Provider>;
}

export const useWorkTime = () => useContext(WorkTimeContext);

/** A price as time worked ("12h 30m"), or null when the feature is off or there's no price. */
export function useTimeWorked() {
  const { workTime } = useWorkTime();
  const active = workTime?.enabled ? workTime : null;
  return (price: number | null | undefined) => formatWorkTime(price, active);
}

/** Small "⏱ 12h 30m" label; renders nothing when the feature is off. */
export function TimeWorked({ price, className, suffix }: { price: number | null | undefined; className?: string; suffix?: string }) {
  const label = useTimeWorked()(price);
  if (!label) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 tabular text-xs text-muted", className)} title="Time worked to pay for this">
      <Clock size={12} className="shrink-0" />
      {label}
      {suffix}
    </span>
  );
}

type Draft = {
  enabled: boolean;
  yearlyIncome: string;
  hoursPerWeek: string;
  weeksPerYear: string;
  payBasis: WorkTime["payBasis"];
  taxRate: string;
  location: string;
  filingStatus: FilingStatus;
  taxEstimate: TaxEstimate | null;
};

function toDraft(w: WorkTime | null): Draft {
  return {
    enabled: w?.enabled ?? true,
    yearlyIncome: w ? String(w.yearlyIncome) : "",
    hoursPerWeek: String(w?.hoursPerWeek ?? 40),
    weeksPerYear: String(w?.weeksPerYear ?? 52),
    payBasis: w?.payBasis ?? "gross",
    taxRate: w?.taxRate == null ? "" : String(w.taxRate),
    location: w?.location ?? "",
    filingStatus: w?.filingStatus ?? "single",
    taxEstimate: w?.taxEstimate ?? null,
  };
}

/** The draft as settings, or an error message saying what to fix. */
function fromDraft(d: Draft): WorkTime | string {
  const yearlyIncome = Number(d.yearlyIncome);
  const hoursPerWeek = Number(d.hoursPerWeek);
  const weeksPerYear = Number(d.weeksPerYear);
  if (!(yearlyIncome > 0)) return "Enter your yearly income.";
  if (!(hoursPerWeek > 0 && hoursPerWeek <= 168)) return "Hours per week must be between 1 and 168.";
  if (!(weeksPerYear > 0 && weeksPerYear <= 52)) return "Weeks per year must be between 1 and 52.";
  const taxRate = d.taxRate.trim() === "" ? null : Number(d.taxRate);
  if (taxRate != null && !(taxRate >= 0 && taxRate <= 90)) return "The tax rate must be between 0% and 90%.";
  if (d.payBasis === "take_home" && taxRate == null) return "For take-home pay, enter a tax rate or estimate one for your location.";
  return {
    enabled: d.enabled,
    yearlyIncome,
    hoursPerWeek,
    weeksPerYear,
    payBasis: d.payBasis,
    taxRate,
    location: d.location.trim() || null,
    filingStatus: d.filingStatus,
    taxEstimate: d.taxEstimate,
  };
}

/** "Work time": yearly income, hours and taxes, for showing prices as time worked. Mount only while open. */
export function WorkTimeSheet({ onClose }: { onClose: () => void }) {
  const { workTime, setWorkTime } = useWorkTime();
  const [draft, setDraft] = useState<Draft>(() => toDraft(workTime));
  const [busy, setBusy] = useState<"save" | "clear" | "taxes" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const parsed = fromDraft(draft);
  const settings = typeof parsed === "string" ? null : parsed;
  const income = Number(draft.yearlyIncome);
  const estimate = draft.taxEstimate;
  const estimateStale =
    estimate != null &&
    (estimate.yearlyIncome !== income ||
      estimate.location.trim().toLowerCase() !== draft.location.trim().toLowerCase() ||
      estimate.filingStatus !== draft.filingStatus);

  const estimateTaxes = async () => {
    if (!(income > 0)) return setError("Enter your yearly income first.");
    if (draft.location.trim().length < 2) return setError("Enter where you live and work, e.g. “Los Angeles, CA”.");
    setBusy("taxes");
    setError(null);
    try {
      const r = await api<{ estimate: TaxEstimate }>(
        "/api/work-time/taxes",
        jsonBody({ yearlyIncome: income, location: draft.location.trim(), filingStatus: draft.filingStatus }),
      );
      set({ taxEstimate: r.estimate, taxRate: String(r.estimate.effectiveRate) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't estimate your taxes");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (typeof parsed === "string") return setError(parsed);
    setBusy("save");
    setError(null);
    try {
      const r = await api<{ workTime: WorkTime | null }>("/api/work-time", jsonBody(parsed, "PUT"));
      setWorkTime(r.workTime);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      setBusy(null);
    }
  };

  const clear = async () => {
    setBusy("clear");
    setError(null);
    try {
      await api("/api/work-time", { method: "DELETE" });
      setWorkTime(null);
      setDraft(toDraft(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't clear it");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Work time"
      footer={
        <div className="flex gap-2">
          <Button className="flex-1" onClick={clear} disabled={busy != null || !workTime}>
            {busy === "clear" ? <Spinner /> : <Trash2 size={16} />} Clear
          </Button>
          <Button variant="primary" className="flex-[2]" onClick={save} disabled={busy != null}>
            {busy === "save" ? <Spinner /> : <Check size={16} />} Save
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="text-sm text-muted">
          See every price as the years, workdays, hours and minutes of work it takes to pay for it. Your income stays on
          your computer; it&apos;s only sent to Claude when you estimate your taxes.
        </p>
        {error && <ErrorNote>{error}</ErrorNote>}

        <button
          type="button"
          onClick={() => set({ enabled: !draft.enabled })}
          aria-pressed={draft.enabled}
          className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-3 py-3 text-left text-sm font-medium"
        >
          <span className="flex items-center gap-2">
            <Clock size={16} className="text-accent" /> Show prices as time worked
          </span>
          <Switch on={draft.enabled} />
        </button>

        <Field label="Yearly income before tax ($)">
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            placeholder="60000"
            value={draft.yearlyIncome}
            onChange={(e) => set({ yearlyIncome: e.target.value })}
            autoFocus={!workTime}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hours per week">
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={168}
              step="any"
              value={draft.hoursPerWeek}
              onChange={(e) => set({ hoursPerWeek: e.target.value })}
            />
          </Field>
          <Field label="Weeks per year">
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={52}
              step="any"
              value={draft.weeksPerYear}
              onChange={(e) => set({ weeksPerYear: e.target.value })}
            />
          </Field>
        </div>

        <Field label="Count time from">
          <div className="flex rounded-xl bg-surface-2 p-1 text-sm">
            {(
              [
                ["gross", "Before tax"],
                ["take_home", "Take-home pay"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => set({ payBasis: id })}
                aria-pressed={draft.payBasis === id}
                className={cn("flex-1 rounded-lg py-1.5 font-medium", draft.payBasis === id ? "bg-surface shadow-sm" : "text-muted")}
              >
                {label}
              </button>
            ))}
          </div>
        </Field>

        {draft.payBasis === "take_home" && (
          <div className="flex flex-col gap-3 rounded-2xl border border-border p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Where you live and work">
                <Input value={draft.location} onChange={(e) => set({ location: e.target.value })} placeholder="Los Angeles, CA" />
              </Field>
              <Field label="Filing status">
                <select
                  value={draft.filingStatus}
                  onChange={(e) => set({ filingStatus: e.target.value as FilingStatus })}
                  className={selectClass}
                >
                  {FILING_STATUSES.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Button onClick={estimateTaxes} disabled={busy != null}>
              {busy === "taxes" ? <Spinner /> : <Landmark size={16} />}
              {busy === "taxes" ? "Looking up tax rates…" : estimate ? "Estimate again" : "Estimate taxes for my location"}
            </Button>
            {busy === "taxes" && <p className="text-xs text-muted">Claude is checking this year&apos;s rates. This takes about a minute.</p>}

            <Field label="Effective tax rate (%)">
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                max={90}
                step="0.1"
                placeholder="25"
                value={draft.taxRate}
                onChange={(e) => set({ taxRate: e.target.value })}
              />
              <span className="text-xs text-muted">All your taxes as a share of your income. Estimate it above, or type your own.</span>
            </Field>

            {estimate && <TaxBreakdown estimate={estimate} stale={estimateStale} />}
          </div>
        )}

        {settings && (
          <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-sm">
            {settings.payBasis === "take_home" && (
              <p>
                Take-home pay: <span className="font-semibold">{money(countedIncome(settings), { whole: true })}</span> a year.
              </p>
            )}
            <p>
              You earn about <span className="font-semibold">{money(hourlyRate(settings))}</span> an hour
              {settings.payBasis === "take_home" ? " after tax" : " before tax"}. A $100 purchase is{" "}
              <span className="font-semibold">{formatWorkTime(100, settings)}</span> of work.
            </p>
            <p className="mt-1 text-xs text-muted">
              Times are in work years, workdays of {Math.round((settings.hoursPerWeek / 5) * 10) / 10}h, hours and minutes.
            </p>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className={cn("relative h-6 w-10 shrink-0 rounded-full transition-colors", on ? "bg-accent" : "bg-border")}>
      <span className={cn("absolute top-0.5 size-5 rounded-full bg-surface shadow transition-all", on ? "left-[18px]" : "left-0.5")} />
    </span>
  );
}

function TaxBreakdown({ estimate, stale }: { estimate: TaxEstimate; stale: boolean }) {
  const rows = [
    ["Federal income tax", estimate.federal],
    ["State income tax", estimate.state],
    ["Local income tax", estimate.local],
    ["Social Security & Medicare", estimate.payroll],
  ] as const;
  const status = FILING_STATUSES.find((f) => f.id === estimate.filingStatus)?.label ?? estimate.filingStatus;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-xs text-muted">
        {estimate.taxYear} estimate for {money(estimate.yearlyIncome, { whole: true })} in {estimate.location}, {status.toLowerCase()}
      </p>
      {stale && (
        <p className="rounded-lg bg-accent/10 px-2 py-1.5 text-xs">Your income, location or filing status changed since this estimate. Estimate again to update it.</p>
      )}
      <dl className="flex flex-col gap-1">
        {rows
          .filter(([label, v]) => v > 0 || label !== "Local income tax")
          .map(([label, v]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-muted">{label}</dt>
              <dd className="tabular">{money(v, { whole: true })}</dd>
            </div>
          ))}
        <div className="flex justify-between gap-2 border-t border-border pt-1 font-semibold">
          <dt>Total</dt>
          <dd className="tabular">
            {money(estimate.total, { whole: true })} · {estimate.effectiveRate}%
          </dd>
        </div>
      </dl>
      {estimate.notes && <p className="text-xs text-muted">{estimate.notes}</p>}
      {estimate.sources.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {estimate.sources.slice(0, 4).map((s) => (
            <li key={s.url} className="min-w-0">
              <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-xs text-accent hover:underline">
                <ExternalLink size={11} className="shrink-0" />
                <span className="truncate">{s.title || s.url}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
