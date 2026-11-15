"use client";

import { BookHeart, Check, Feather, Pencil, Plus, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { JOY_JOURNAL_KINDS, LET_GO_JOURNAL_KINDS, type JournalEntry, type JournalKind } from "@/db/schema";
import { api, jsonBody } from "@/lib/client";
import { Button, cn, ErrorNote, Input, Spinner, Textarea } from "./ui";

type KindOption = { id: JournalKind; label: string; placeholder: string; className: string };

export const JOURNAL_KIND_OPTIONS: KindOption[] = [
  {
    id: "joy",
    label: "✨ Joy",
    placeholder: "A moment it made you happy…",
    className: "bg-accent/15 text-accent",
  },
  {
    id: "love",
    label: "❤️ Love",
    placeholder: "What you love about it…",
    className: "bg-good/15 text-good",
  },
  {
    id: "dislike",
    label: "👎 Dislike",
    placeholder: "What bugs you about it…",
    className: "bg-bad/15 text-bad",
  },
  {
    id: "reason",
    label: "🕊️ Why",
    placeholder: "Why you let it go…",
    className: "bg-surface-2 text-foreground ring-1 ring-border",
  },
  {
    id: "gratitude",
    label: "🙏 Thanks",
    placeholder: "Thank it for what it gave you…",
    className: "bg-accent/15 text-accent",
  },
  {
    id: "lesson",
    label: "💡 Lesson",
    placeholder: "What it taught you about what to buy…",
    className: "bg-warn/15 text-warn",
  },
];
const KIND = Object.fromEntries(JOURNAL_KIND_OPTIONS.map((k) => [k.id, k])) as Record<JournalKind, KindOption>;

/** The joy journal (for things the user has) and the letting-go log (for things they let go of) share one table. */
const VARIANTS = {
  joy: {
    kinds: JOY_JOURNAL_KINDS as readonly JournalKind[],
    title: "Joy journal",
    icon: BookHeart,
    empty:
      "Note the moments this brings you joy, and what you love or dislike about it. Over time it shows whether it's still a keeper.",
  },
  letGo: {
    kinds: LET_GO_JOURNAL_KINDS as readonly JournalKind[],
    title: "Letting go",
    icon: Feather,
    empty: "Write down why you let this go, thank it for what it gave you, and what it taught you about what to buy next time.",
  },
} as const;
export type JournalVariant = keyof typeof VARIANTS;

const todayIso = () => new Date().toLocaleDateString("en-CA");
const asDate = (iso: string) => new Date(`${iso}T00:00`);

function dayLabel(iso: string) {
  const days = Math.round((asDate(todayIso()).getTime() - asDate(iso).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return asDate(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
const monthKey = (iso: string) => iso.slice(0, 7);
const monthLabel = (key: string) => asDate(`${key}-01`).toLocaleDateString(undefined, { month: "long", year: "numeric" });

/** Entries shown before "Show all", so a long journal doesn't bury the rest of the item. */
const PREVIEW_COUNT = 5;

type Draft = { kind: JournalKind; text: string; entryDate: string };
const emptyDraft = (kind: JournalKind): Draft => ({ kind, text: "", entryDate: todayIso() });

/** Kind picker, note and date: used to write a new entry and to edit one. */
function EntryEditor({
  kinds,
  draft,
  onChange,
  onSubmit,
  onCancel,
  busy,
  submitLabel,
}: {
  kinds: readonly JournalKind[];
  draft: Draft;
  onChange: (d: Draft) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  busy: boolean;
  submitLabel: string;
}) {
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex rounded-xl bg-surface-2 p-1 text-sm" role="radiogroup" aria-label="What is this entry about?">
        {JOURNAL_KIND_OPTIONS.filter((k) => kinds.includes(k.id)).map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={draft.kind === k.id}
            onClick={() => onChange({ ...draft, kind: k.id })}
            className={cn(
              "flex-1 rounded-lg py-1.5 font-medium transition-colors",
              draft.kind === k.id ? "bg-surface shadow-sm" : "text-muted hover:text-foreground",
            )}
          >
            {k.label}
          </button>
        ))}
      </div>
      <Textarea
        rows={3}
        value={draft.text}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
        placeholder={KIND[draft.kind].placeholder}
        aria-label="Journal entry"
        maxLength={5000}
      />
      <div className="flex items-center gap-2">
        <Input
          type="date"
          value={draft.entryDate}
          max={todayIso()}
          onChange={(e) => onChange({ ...draft, entryDate: e.target.value })}
          aria-label="Entry date"
          className="w-auto flex-1 py-2"
        />
        {onCancel && (
          <Button size="sm" onClick={onCancel} disabled={busy} aria-label="Cancel editing">
            <X size={15} />
          </Button>
        )}
        <Button type="submit" size="sm" variant="primary" disabled={busy || !draft.text.trim() || !draft.entryDate}>
          {busy ? <Spinner /> : submitLabel === "Add" ? <Plus size={15} /> : <Check size={15} />} {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Joy journal: dated notes about the joy an item brings and what the user loves or dislikes about it.
 * With variant "letGo", the letting-go log: why the user let it go, a thank-you, and lessons learned.
 */
export function JoyJournal({
  itemId,
  variant = "joy",
  onChanged,
}: {
  itemId: number;
  variant?: JournalVariant;
  onChanged?: () => void;
}) {
  const v = VARIANTS[variant];
  const [allEntries, setEntries] = useState<JournalEntry[] | null>(null);
  const entries = useMemo(() => allEntries?.filter((e) => v.kinds.includes(e.kind)) ?? null, [allEntries, v]);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(v.kinds[0]));
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<{ id: number; draft: Draft } | null>(null);
  const [filter, setFilter] = useState<JournalKind | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ entries: JournalEntry[] }>(`/api/items/${itemId}/journal`)
      .then((r) => setEntries(r.entries))
      .catch((err: Error) => {
        setError(err.message || "Couldn't load the journal");
        setEntries([]);
      });
  }, [itemId]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const sortEntries = (list: JournalEntry[]) =>
    [...list].sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.createdAt.localeCompare(a.createdAt) || b.id - a.id);

  const add = () =>
    run("add", async () => {
      const entry = await api<JournalEntry>(`/api/items/${itemId}/journal`, jsonBody(draft));
      setEntries((list) => sortEntries([entry, ...(list ?? [])]));
      setDraft(emptyDraft(draft.kind));
      setComposing(false);
    });

  const save = () =>
    editing &&
    run(`edit:${editing.id}`, async () => {
      const entry = await api<JournalEntry>(`/api/items/${itemId}/journal/${editing.id}`, jsonBody(editing.draft, "PATCH"));
      setEntries((list) => sortEntries((list ?? []).map((e) => (e.id === entry.id ? entry : e))));
      setEditing(null);
    });

  const remove = (entry: JournalEntry) =>
    confirm("Delete this journal entry?") &&
    run(`delete:${entry.id}`, async () => {
      await api(`/api/items/${itemId}/journal/${entry.id}`, { method: "DELETE" });
      setEntries((list) => (list ?? []).filter((e) => e.id !== entry.id));
    });

  const counts = useMemo(() => {
    const c = Object.fromEntries(JOURNAL_KIND_OPTIONS.map((k) => [k.id, 0])) as Record<JournalKind, number>;
    for (const e of entries ?? []) c[e.kind]++;
    return c;
  }, [entries]);

  /** Shown entries, grouped by month and then by day, newest first. */
  const months = useMemo(() => {
    const out: { key: string; days: { date: string; entries: JournalEntry[] }[] }[] = [];
    let shown = 0;
    for (const e of entries ?? []) {
      if (filter && e.kind !== filter) continue;
      if (!showAll && shown++ >= PREVIEW_COUNT) break;
      let month = out.at(-1);
      if (month?.key !== monthKey(e.entryDate)) out.push((month = { key: monthKey(e.entryDate), days: [] }));
      let day = month.days.at(-1);
      if (day?.date !== e.entryDate) month.days.push((day = { date: e.entryDate, entries: [] }));
      day.entries.push(e);
    }
    return out;
  }, [entries, filter, showAll]);
  const matching = filter ? counts[filter] : (entries?.length ?? 0);

  const total = entries?.length ?? 0;

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border p-3.5" aria-label={v.title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <v.icon size={16} className="text-accent" /> {v.title}
          {total > 0 && <span className="font-normal text-muted">· {total}</span>}
        </h3>
        {!composing && (
          <Button size="sm" onClick={() => setComposing(true)}>
            <Plus size={15} /> New entry
          </Button>
        )}
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {composing && (
        <EntryEditor
          kinds={v.kinds}
          draft={draft}
          onChange={setDraft}
          onSubmit={() => void add()}
          onCancel={() => setComposing(false)}
          busy={busy === "add"}
          submitLabel="Add"
        />
      )}

      {entries == null ? (
        <div className="flex justify-center py-4">
          <Spinner className="text-accent" />
        </div>
      ) : total === 0 ? (
        !composing && (
          <p className="text-sm text-muted">{v.empty}</p>
        )
      ) : (
        <>
          {/* Filter by kind; only worth showing once there's more than one kind. */}
          {Object.values(counts).filter(Boolean).length > 1 && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <FilterChip active={filter == null} onClick={() => setFilter(null)}>
                All {total}
              </FilterChip>
              {JOURNAL_KIND_OPTIONS.filter((k) => counts[k.id] > 0).map((k) => (
                <FilterChip key={k.id} active={filter === k.id} onClick={() => setFilter(filter === k.id ? null : k.id)}>
                  {k.label} {counts[k.id]}
                </FilterChip>
              ))}
            </div>
          )}

          <ol className="flex flex-col gap-3">
            {months.map((month) => (
              <li key={month.key} className="flex flex-col gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">{monthLabel(month.key)}</p>
                <ol className="flex flex-col gap-2 border-l-2 border-border pl-3">
                  {month.days.map((day) => (
                    <li key={day.date} className="flex flex-col gap-1.5">
                      <time dateTime={day.date} className="text-xs font-medium">
                        {dayLabel(day.date)}
                      </time>
                      {day.entries.map((entry) =>
                        editing?.id === entry.id ? (
                          <EntryEditor
                            key={entry.id}
                            kinds={v.kinds}
                            draft={editing.draft}
                            onChange={(d) => setEditing({ id: entry.id, draft: d })}
                            onSubmit={() => void save()}
                            onCancel={() => setEditing(null)}
                            busy={busy === `edit:${entry.id}`}
                            submitLabel="Save"
                          />
                        ) : (
                          <div key={entry.id} className="group flex items-start gap-2 rounded-xl bg-surface-2 p-2.5">
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <span
                                className={cn(
                                  "self-start rounded-full px-2 py-0.5 text-[11px] font-semibold",
                                  KIND[entry.kind].className,
                                )}
                              >
                                {KIND[entry.kind].label}
                              </span>
                              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{entry.text}</p>
                            </div>
                            <div className="flex shrink-0 gap-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditing({ id: entry.id, draft: { kind: entry.kind, text: entry.text, entryDate: entry.entryDate } })
                                }
                                className="rounded-lg p-1.5 text-muted hover:bg-border hover:text-foreground"
                                aria-label="Edit entry"
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => remove(entry)}
                                disabled={busy === `delete:${entry.id}`}
                                className="rounded-lg p-1.5 text-muted hover:bg-border hover:text-bad"
                                aria-label="Delete entry"
                              >
                                {busy === `delete:${entry.id}` ? <Spinner /> : <Trash2 size={14} />}
                              </button>
                            </div>
                          </div>
                        ),
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          {matching > PREVIEW_COUNT && (
            <Button size="sm" variant="ghost" className="self-start" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show fewer" : `Show all ${matching}`}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full px-2.5 py-1 font-medium transition-colors",
        active ? "bg-foreground text-surface" : "bg-surface-2 text-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
