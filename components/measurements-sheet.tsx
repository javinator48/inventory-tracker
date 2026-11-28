"use client";

import { Check, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, jsonBody } from "@/lib/client";
import {
  FIT_PREFERENCES,
  fromDisplay,
  type LengthUnit,
  MEASUREMENT_FIELDS,
  type MeasurementKey,
  type Measurements,
  toDisplay,
  unitLabel,
} from "@/lib/measurements";
import { Button, cn, ErrorNote, Field, Input, Sheet, Spinner, Textarea } from "./ui";

type Draft = {
  unit: LengthUnit;
  values: Record<MeasurementKey, string>;
  shoeSize: string;
  usualSizes: string;
  fit: Measurements["fit"];
  notes: string;
};

const FIT_LABELS = { slim: "Slim", regular: "Regular", relaxed: "Relaxed" } as const;

function toDraft(m: Measurements | null): Draft {
  const unit = m?.unit ?? "in";
  const values = Object.fromEntries(
    MEASUREMENT_FIELDS.map((f) => [f.key, String(toDisplay(m?.[f.key] ?? null, f.kind, unit) ?? "")]),
  ) as Record<MeasurementKey, string>;
  return { unit, values, shoeSize: m?.shoeSize ?? "", usualSizes: m?.usualSizes ?? "", fit: m?.fit ?? null, notes: m?.notes ?? "" };
}

function fromDraft(d: Draft): Measurements {
  const nums = Object.fromEntries(
    MEASUREMENT_FIELDS.map((f) => [f.key, fromDisplay(d.values[f.key].trim() === "" ? null : Number(d.values[f.key]), f.kind, d.unit)]),
  ) as Record<MeasurementKey, number | null>;
  const text = (s: string) => s.trim() || null;
  return { unit: d.unit, ...nums, shoeSize: text(d.shoeSize), usualSizes: text(d.usualSizes), fit: d.fit, notes: text(d.notes) };
}

/** "My sizes": the user's body measurements, used to pick sizes from sellers' size charts. Mount only while open. */
export function MeasurementsSheet({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ measurements: Measurements | null }>("/api/measurements")
      .then((r) => setDraft(toDraft(r.measurements)))
      .catch((err: Error) => {
        setError(err.message || "Couldn't load your measurements");
        setDraft(toDraft(null));
      });
  }, []);

  /** Switching units converts what's already typed, so nothing has to be re-entered. */
  const switchUnit = (unit: LengthUnit) => {
    if (!draft || draft.unit === unit) return;
    setDraft(toDraft({ ...fromDraft(draft), unit }));
  };

  const save = async () => {
    if (!draft) return;
    setBusy("save");
    setError(null);
    try {
      await api("/api/measurements", jsonBody(fromDraft(draft), "PUT"));
      onSaved?.();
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
      await api("/api/measurements", { method: "DELETE" });
      setDraft(toDraft(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't clear them");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="My sizes"
      footer={
        draft && (
          <div className="flex gap-2">
            <Button className="flex-1" onClick={clear} disabled={busy != null} aria-label="Clear all measurements">
              {busy === "clear" ? <Spinner /> : <Trash2 size={16} />} Clear
            </Button>
            <Button variant="primary" className="flex-[2]" onClick={save} disabled={busy != null}>
              {busy === "save" ? <Spinner /> : <Check size={16} />} Save
            </Button>
          </div>
        )
      }
    >
      {!draft ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-6 text-accent" />
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="text-sm text-muted">
            When you check clothes or shoes before buying, or ask the assistant, Claude compares these with the seller&apos;s
            size chart to pick your size. Fill in what you know; more measurements make it more accurate. They stay on
            your computer and are only sent to Claude for a size check.
          </p>
          {error && <ErrorNote>{error}</ErrorNote>}

          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Units</span>
            <div className="flex rounded-xl bg-surface-2 p-1">
              {(["in", "cm"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => switchUnit(u)}
                  aria-pressed={draft.unit === u}
                  className={cn("rounded-lg px-3 py-1 font-medium", draft.unit === u ? "bg-surface shadow-sm" : "text-muted")}
                >
                  {u === "in" ? "in / lb" : "cm / kg"}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {MEASUREMENT_FIELDS.map((f) => (
              <Field key={f.key} label={`${f.label} (${unitLabel(f.kind, draft.unit)})`}>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.1"
                  value={draft.values[f.key]}
                  onChange={(e) => setDraft({ ...draft, values: { ...draft.values, [f.key]: e.target.value } })}
                />
                {f.hint && <span className="text-xs text-muted">{f.hint}</span>}
              </Field>
            ))}
            <Field label="Shoe size">
              <Input value={draft.shoeSize} onChange={(e) => setDraft({ ...draft, shoeSize: e.target.value })} placeholder="US 10.5" />
            </Field>
          </div>

          <Field label="Preferred fit">
            <div className="flex rounded-xl bg-surface-2 p-1 text-sm">
              {FIT_PREFERENCES.map((fit) => (
                <button
                  key={fit}
                  type="button"
                  onClick={() => setDraft({ ...draft, fit: draft.fit === fit ? null : fit })}
                  aria-pressed={draft.fit === fit}
                  className={cn("flex-1 rounded-lg py-1.5 font-medium", draft.fit === fit ? "bg-surface shadow-sm" : "text-muted")}
                >
                  {FIT_LABELS[fit]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Sizes that fit you well">
            <Input
              value={draft.usualSizes}
              onChange={(e) => setDraft({ ...draft, usualSizes: e.target.value })}
              placeholder="M in Uniqlo, 32x32 in Levi's 511"
            />
          </Field>
          <Field label="Anything else about fit">
            <Textarea
              rows={2}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="Broad shoulders, long arms, wide feet…"
            />
          </Field>
          {/* Lets Enter on a phone keyboard save. */}
          <button type="submit" hidden />
        </form>
      )}
    </Sheet>
  );
}
