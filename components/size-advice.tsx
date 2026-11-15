"use client";

import { Ruler } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, jsonBody } from "@/lib/client";
import type { SizeAdvice } from "@/lib/types";
import { MeasurementsSheet } from "./measurements-sheet";
import { Button, cn, ErrorNote, Spinner } from "./ui";

const CONFIDENCE = {
  high: { label: "Good match", className: "bg-good/15 text-good" },
  medium: { label: "Likely fit", className: "bg-accent/15 text-accent" },
  low: { label: "Rough guess", className: "bg-warn/15 text-warn" },
} as const;

/** A saved or fresh size recommendation. */
export function SizeAdviceView({ advice }: { advice: SizeAdvice }) {
  if (!advice.applicable) return <p className="text-sm text-muted">{advice.summary}</p>;
  const confidence = CONFIDENCE[advice.confidence];
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {advice.recommendedSize ? (
          <p className="text-2xl font-semibold leading-none">{advice.recommendedSize}</p>
        ) : (
          <p className="text-base font-semibold">No size picked</p>
        )}
        {advice.alternativeSize && <p className="text-sm text-muted">or {advice.alternativeSize}</p>}
        <span className={cn("ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold", confidence.className)}>
          {confidence.label}
        </span>
      </div>
      <p className="text-sm leading-relaxed text-muted">{advice.summary}</p>
      {advice.comparison.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium" />
                <th className="py-1 pr-3 font-medium">You</th>
                <th className="py-1 pr-3 font-medium">{advice.chartType === "garment" ? "Garment" : "Chart"}</th>
                <th className="py-1 font-medium">Fit</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {advice.comparison.map((c) => (
                <tr key={c.measurement} className="border-t border-border">
                  <td className="py-1.5 pr-3 font-medium">{c.measurement}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{c.yours}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{c.chart}</td>
                  <td className="py-1.5 text-muted">{c.fit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {advice.missing.length > 0 && (
        <p className="text-xs text-muted">More accurate with: {advice.missing.join(", ")} (add in My sizes).</p>
      )}
      {advice.sources.length > 0 && (
        <p className="text-xs text-muted">
          Size chart:{" "}
          {advice.sources.slice(0, 2).map((s, i) => (
            <span key={s.url}>
              {i > 0 && ", "}
              <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {s.title}
              </a>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

export type SizeProduct = {
  name: string;
  brand?: string | null;
  model?: string | null;
  category?: string | null;
  description?: string | null;
  url?: string | null;
};

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; advice: SizeAdvice }
  | { status: "needs-measurements" }
  | { status: "error"; message: string };

/**
 * "What size should I get?" for a product: runs the size check (immediately when `auto`),
 * and asks for measurements first if none are saved. Reports a result through `onAdvice`.
 */
export function SizeCard({
  product,
  auto,
  onAdvice,
}: {
  product: SizeProduct;
  auto: boolean;
  onAdvice?: (advice: SizeAdvice | null) => void;
}) {
  const [state, setState] = useState<State>({ status: "idle" });
  const [editing, setEditing] = useState(false);
  const started = useRef(false);
  const productRef = useRef(product);
  const onAdviceRef = useRef(onAdvice);
  useEffect(() => {
    productRef.current = product;
    onAdviceRef.current = onAdvice;
  });

  const run = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const { advice } = await api<{ advice: SizeAdvice }>("/api/size", jsonBody({ product: productRef.current }));
      setState({ status: "done", advice });
      onAdviceRef.current?.(advice);
    } catch (err) {
      // The API answers 409 when no measurements are saved.
      if (err instanceof ApiError && err.status === 409) setState({ status: "needs-measurements" });
      else setState({ status: "error", message: err instanceof Error ? err.message : "Couldn't check the size" });
    }
  }, []);

  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    // Deferred so the state update doesn't happen synchronously inside the effect.
    queueMicrotask(() => void run());
  }, [auto, run]);

  // Something that doesn't come in sizes and wasn't asked about: nothing to show.
  if (state.status === "done" && !state.advice.applicable && auto) return null;

  return (
    <section className="flex flex-col gap-2 rounded-2xl bg-surface-2 p-3.5">
      <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
        <Ruler size={14} /> Your size
      </h3>
      {state.status === "idle" && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">Comes in sizes? Compare the size chart with your measurements.</p>
          <Button size="sm" variant="primary" onClick={() => void run()}>
            Find my size
          </Button>
        </div>
      )}
      {state.status === "loading" && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner className="text-accent" /> Reading the size chart…
        </p>
      )}
      {state.status === "needs-measurements" && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">Add your measurements and I&apos;ll pick the size that fits.</p>
          <Button size="sm" variant="primary" onClick={() => setEditing(true)}>
            Add them
          </Button>
        </div>
      )}
      {state.status === "error" && (
        <>
          <ErrorNote>{state.message}</ErrorNote>
          <Button size="sm" className="self-start" onClick={() => void run()}>
            Try again
          </Button>
        </>
      )}
      {state.status === "done" && <SizeAdviceView advice={state.advice} />}
      {editing && <MeasurementsSheet onClose={() => setEditing(false)} onSaved={() => void run()} />}
    </section>
  );
}
