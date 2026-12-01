import React, { useMemo, useRef, useState } from 'react';
import { Copy, Ellipsis, Filter, Repeat, RotateCcw, Sparkles } from 'lucide-react';
import type { BudgetCategory, BudgetMonthResponse } from '@shared/types';
import { apiFetch } from '../../lib/api';
import { useFinancialValues } from '../../lib/valueVisibility';
import {
  buildInitialDrafts,
  categoryCarryIn,
  centsToDraftInput,
  computePlanSummary,
  shortMonth,
  type BudgetReferences,
} from '../../lib/budgetPlanning';
import { Sheet } from '../Sheet';
import { Tile } from '../Tile';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Alert } from '@client/components/ui/alert';
import { Menu, type MenuEntry } from '@client/components/ui/menu';

interface PlanMonthSheetProps {
  data: BudgetMonthResponse;
  monthName: string;
  baseCurrency: string;
  references: BudgetReferences;
  initialMode: 'current' | 'copy-prev';
  onClose: () => void;
  onSaved: (message: string) => void;
  onPartialSave?: () => void;
}

const muted = { color: 'var(--text-muted)' };

/**
 * Rapid month-level budget planner built for phones (and keyboard-friendly on desktop).
 * Flat hairline-divided rows inside the sheet, live "To budget" pinned above, keyboard-pinned
 * quick-fill suggestions for the focused category, and one batch save to Actual.
 */
export function PlanMonthSheet({
  data,
  monthName,
  baseCurrency,
  references,
  initialMode,
  onClose,
  onSaved,
  onPartialSave,
}: PlanMonthSheetProps) {
  const { formatMoney } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const compactMoney = (cents: number) => formatMoney(cents / 100, baseCurrency, Math.abs(cents) >= 1_000_000);

  const [drafts, setDrafts] = useState<Record<string, string>>(() => buildInitialDrafts(data, references, initialMode));
  const [fillNotice, setFillNotice] = useState<string | null>(() =>
    initialMode === 'copy-prev' && references.prevMonth ? `Prefilled from ${shortMonth(references.prevMonth)}` : null,
  );
  // Snapshot category ids when toggling "Unbudgeted" on so rows don't vanish mid-typing.
  const [unbudgetedFilter, setUnbudgetedFilter] = useState<ReadonlySet<string> | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const expenseGroups = useMemo(
    () => data.groups.filter((g) => !g.isIncome && g.categories.length > 0),
    [data.groups],
  );
  const allExpenseCategories = useMemo(
    () => expenseGroups.flatMap((g) => g.categories),
    [expenseGroups],
  );
  const summary = useMemo(() => computePlanSummary(data, drafts), [data, drafts]);

  const prevMonth = references.prevMonth;
  const prevShort = prevMonth ? shortMonth(prevMonth) : null;

  const { prevTotalBudgeted, avgTotalSpent, emptyWithPrevCount } = useMemo(() => {
    let prevTotal = 0;
    let avgTotal = 0;
    let emptyPrev = 0;
    for (const c of allExpenseCategories) {
      const ref = references.byCategory[c.id];
      const pb = ref?.prevBudgeted ?? 0;
      const avg = ref?.avgSpent && ref.avgSpent > 0 ? ref.avgSpent : 0;
      if (pb > 0) prevTotal += pb;
      if (avg > 0) avgTotal += avg;
      if ((summary.parsedById[c.id] ?? 0) === 0 && pb > 0) emptyPrev += 1;
    }
    return { prevTotalBudgeted: prevTotal, avgTotalSpent: avgTotal, emptyWithPrevCount: emptyPrev };
  }, [allExpenseCategories, references.byCategory, summary.parsedById]);

  const visibleGroups = useMemo(() => {
    if (!unbudgetedFilter) return expenseGroups;
    return expenseGroups
      .map((g) => ({ ...g, categories: g.categories.filter((c) => unbudgetedFilter.has(c.id)) }))
      .filter((g) => g.categories.length > 0);
  }, [expenseGroups, unbudgetedFilter]);

  const visibleOrder = useMemo(
    () => visibleGroups.flatMap((g) => g.categories.map((c) => c.id)),
    [visibleGroups],
  );

  const focusedCategory = useMemo(
    () => (focusedId ? allExpenseCategories.find((c) => c.id === focusedId) ?? null : null),
    [allExpenseCategories, focusedId],
  );

  const focusedSuggestions = useMemo(() => {
    if (!focusedCategory) return [];
    const items: Array<{ label: string; cents: number }> = [];
    const seen = new Set<number>();
    const add = (label: string, cents: number | null | undefined) => {
      if (cents === null || cents === undefined || cents <= 0 || seen.has(cents)) return;
      seen.add(cents);
      items.push({ label, cents });
    };
    if (focusedCategory.balance < 0) {
      add('Cover', focusedCategory.budgeted - focusedCategory.balance);
    }
    const ref = references.byCategory[focusedCategory.id];
    if (ref) {
      add(prevShort ?? 'Last mo', ref.prevBudgeted);
      add(`Spent ${prevShort ?? 'last'}`, ref.prevSpent);
      add('3-mo avg', ref.avgSpent);
    }
    return items;
  }, [focusedCategory, references.byCategory, prevShort]);

  function setCategoryDraft(categoryId: string, value: string) {
    setDrafts((prev) => ({ ...prev, [categoryId]: value }));
    setError(null);
  }

  function applyFill(kind: 'copy-prev' | 'fill-empty-prev' | 'avg-spent' | 'reset' | 'zero-all') {
    setError(null);
    if (kind === 'reset') {
      setDrafts(buildInitialDrafts(data, references, 'current'));
      setFillNotice(null);
      return;
    }
    if (kind === 'zero-all') {
      const next: Record<string, string> = {};
      for (const c of allExpenseCategories) next[c.id] = '';
      setDrafts(next);
      setFillNotice('Cleared all amounts to 0');
      return;
    }
    if (kind === 'copy-prev') {
      setDrafts(buildInitialDrafts(data, references, 'copy-prev'));
      setFillNotice(prevShort ? `Filled from ${prevShort}` : 'Filled from last month');
      return;
    }
    if (kind === 'fill-empty-prev') {
      const next: Record<string, string> = { ...drafts };
      let filled = 0;
      for (const c of allExpenseCategories) {
        const current = summary.parsedById[c.id] ?? c.budgeted;
        const prev = references.byCategory[c.id]?.prevBudgeted;
        if (current === 0 && prev && prev > 0) {
          next[c.id] = centsToDraftInput(prev);
          filled += 1;
        }
      }
      setDrafts(next);
      if (filled > 0) setFillNotice(`Filled ${filled} unbudgeted from ${prevShort ?? 'last month'}`);
      return;
    }
    if (kind === 'avg-spent') {
      const next: Record<string, string> = {};
      for (const c of allExpenseCategories) {
        const avg = references.byCategory[c.id]?.avgSpent;
        next[c.id] = centsToDraftInput(avg && avg > 0 ? avg : 0);
      }
      setDrafts(next);
      setFillNotice('Filled from 3-month average spent');
    }
  }

  function toggleUnbudgetedFilter() {
    if (unbudgetedFilter) {
      setUnbudgetedFilter(null);
      return;
    }
    const ids = new Set<string>();
    for (const c of allExpenseCategories) {
      if ((summary.parsedById[c.id] ?? c.budgeted) === 0) ids.add(c.id);
    }
    if (ids.size > 0) setUnbudgetedFilter(ids);
  }

  function focusNext(currentId: string) {
    const idx = visibleOrder.indexOf(currentId);
    if (idx >= 0 && idx + 1 < visibleOrder.length) {
      const nextInput = inputRefs.current[visibleOrder[idx + 1]];
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
        return;
      }
    }
    inputRefs.current[currentId]?.blur();
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (summary.invalidIds.size > 0) {
      setError('Fix the highlighted amounts before saving.');
      const firstInvalid = visibleOrder.find((id) => summary.invalidIds.has(id));
      if (firstInvalid) inputRefs.current[firstInvalid]?.focus();
      return;
    }
    if (summary.changes.length === 0) {
      onClose();
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; updatedCount?: number }>(
        `/api/budget/${encodeURIComponent(data.month)}/batch`,
        {
          method: 'POST',
          body: JSON.stringify({ updates: summary.changes }),
        },
      );
      const count = res.updatedCount ?? summary.changes.length;
      onSaved(`Updated ${count} categor${count === 1 ? 'y' : 'ies'} for ${shortMonth(data.month)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save budget changes.';
      setError(msg);
      if (msg.startsWith('Saved ')) onPartialSave?.();
    } finally {
      setBusy(false);
    }
  }

  function referenceLine(c: BudgetCategory): { text: string; negative?: boolean } | null {
    const carryIn = categoryCarryIn(c);
    const ref = references.byCategory[c.id];
    const parts: string[] = [];

    if (c.balance < 0) {
      parts.push(`${compactMoney(-c.balance)} over`);
    } else if (carryIn > 0) {
      parts.push(`+${compactMoney(carryIn)} carried`);
    } else if (carryIn < 0) {
      parts.push(`−${compactMoney(-carryIn)} carried`);
    }

    if (ref?.prevBudgeted && ref.prevBudgeted > 0) {
      parts.push(`${prevShort ?? 'Last'} ${compactMoney(ref.prevBudgeted)}`);
    } else if (ref?.avgSpent && ref.avgSpent > 0) {
      parts.push(`Avg ${compactMoney(ref.avgSpent)}`);
    } else if (c.spent > 0) {
      parts.push(`${compactMoney(c.spent)} spent`);
    }

    if (parts.length === 0) return null;
    return { text: parts.join(' · '), negative: c.balance < 0 };
  }

  const quickFillMenuItems: MenuEntry[] = [];
  if (prevShort && prevTotalBudgeted > 0) {
    quickFillMenuItems.push({
      label: `Copy ${prevShort} budget`,
      icon: <Copy />,
      hint: compactMoney(prevTotalBudgeted),
      onSelect: () => applyFill('copy-prev'),
    });
  }
  if (prevShort && emptyWithPrevCount > 0 && summary.totalBudgeted > 0) {
    quickFillMenuItems.push({
      label: `Fill unbudgeted from ${prevShort}`,
      icon: <Sparkles />,
      hint: `${emptyWithPrevCount}`,
      onSelect: () => applyFill('fill-empty-prev'),
    });
  }
  if (avgTotalSpent > 0) {
    quickFillMenuItems.push({
      label: 'Use 3-month avg spent',
      icon: <Sparkles />,
      hint: compactMoney(avgTotalSpent),
      onSelect: () => applyFill('avg-spent'),
    });
  }
  if (quickFillMenuItems.length > 0) {
    quickFillMenuItems.push({ type: 'separator' });
  }
  quickFillMenuItems.push(
    {
      label: 'Reset changes',
      icon: <RotateCcw />,
      disabled: summary.changes.length === 0,
      onSelect: () => applyFill('reset'),
    },
    {
      label: 'Clear all to 0',
      destructive: true,
      disabled: summary.totalBudgeted === 0,
      onSelect: () => applyFill('zero-all'),
    },
  );

  const showPrimaryCopy = Boolean(prevShort && prevTotalBudgeted > 0 && summary.totalBudgeted === 0);
  const showPrimaryFillEmpty = Boolean(prevShort && emptyWithPrevCount > 0 && summary.totalBudgeted > 0);
  const showFilterChip = Boolean(
    unbudgetedFilter || (summary.unbudgetedCount > 0 && summary.unbudgetedCount < allExpenseCategories.length),
  );

  const tb = summary.toBudget;
  const fullyBudgeted = tb === 0 && summary.totalBudgeted > 0;
  const hasChanges = summary.changes.length > 0;
  const formId = `plan-month-${data.month}`;

  const headerContent = (
    <div className="flex min-w-0 flex-col gap-3 pt-1">
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span
            className="text-caption"
            style={{ color: tb < 0 ? 'var(--negative)' : fullyBudgeted ? 'var(--positive)' : 'var(--text-muted)' }}
          >
            {tb < 0 ? 'Overbudgeted' : fullyBudgeted ? 'All budgeted' : 'To budget'}
          </span>
          <span
            className="text-stat tabular-nums"
            style={{ color: tb < 0 ? 'var(--negative)' : fullyBudgeted ? 'var(--positive)' : 'var(--text-primary)' }}
          >
            {money(Math.abs(tb))}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end text-right">
          <span className="text-label tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {compactMoney(summary.totalBudgeted)} budgeted
          </span>
          <span
            className="text-caption tabular-nums"
            style={{ color: hasChanges ? 'var(--accent-text)' : 'var(--text-muted)' }}
          >
            {hasChanges
              ? `${summary.changes.length} changed`
              : summary.unbudgetedCount > 0
                ? `${summary.unbudgetedCount} unbudgeted`
                : 'All assigned'}
          </span>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        {showPrimaryCopy && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => applyFill('copy-prev')}
            className="flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-label"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" />
            <span>Copy {prevShort}</span>
          </Button>
        )}
        {showPrimaryFillEmpty && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => applyFill('fill-empty-prev')}
            className="flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-label"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>Fill {emptyWithPrevCount} empty</span>
          </Button>
        )}
        <Menu
          align="start"
          items={quickFillMenuItems}
          trigger={
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              aria-label="More fill options"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            >
              <Ellipsis className="h-4 w-4" />
            </Button>
          }
        />
        {showFilterChip && (
          <Button
            type="button"
            disabled={busy}
            aria-pressed={Boolean(unbudgetedFilter)}
            onClick={toggleUnbudgetedFilter}
            className="ml-auto flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-label transition-colors"
            style={
              unbudgetedFilter
                ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
            }
          >
            <Filter className="h-3.5 w-3.5 shrink-0" />
            <span>{unbudgetedFilter ? 'Unbudgeted' : `Unbudgeted · ${summary.unbudgetedCount}`}</span>
          </Button>
        )}
      </div>
    </div>
  );

  const focusedParsed = focusedCategory ? summary.parsedById[focusedCategory.id] : null;
  const showFocusedAccessory = Boolean(
    focusedCategory && (focusedSuggestions.length > 0 || (focusedParsed !== null && focusedParsed !== 0)),
  );

  const footer = (
    <div className="flex min-w-0 flex-col gap-2.5">
      {showFocusedAccessory && focusedCategory && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="shrink-0 text-caption font-semibold" style={muted}>
            {focusedCategory.name}:
          </span>
          {focusedSuggestions.map((s) => {
            const active = focusedParsed === s.cents;
            return (
              <Button
                key={s.label}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCategoryDraft(focusedCategory.id, centsToDraftInput(s.cents))}
                className="flex min-h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-caption font-semibold tabular-nums transition-colors"
                style={
                  active
                    ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                    : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }
                }
              >
                <span>{s.label}</span>
                <span style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>{compactMoney(s.cents)}</span>
              </Button>
            );
          })}
          {focusedParsed !== null && focusedParsed !== 0 && (
            <Button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCategoryDraft(focusedCategory.id, '')}
              className="flex min-h-9 shrink-0 items-center rounded-xl px-2.5 text-caption font-semibold"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
            >
              Clear
            </Button>
          )}
        </div>
      )}
      {error && <Alert as="p" variant="destructive">{error}</Alert>}
      {!error && summary.invalidIds.size > 0 && (
        <p className="text-caption" style={{ color: 'var(--negative)' }}>
          Check {summary.invalidIds.size === 1 ? 'the highlighted amount' : `${summary.invalidIds.size} highlighted amounts`}.
        </p>
      )}
      {!error && summary.invalidIds.size === 0 && tb < 0 && (
        <p className="text-caption tabular-nums" style={{ color: 'var(--warning)' }}>
          Overbudgeted by {money(-tb)}. You can still save and adjust later.
        </p>
      )}
      <div className="flex gap-3">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose} className="min-h-12 rounded-2xl px-5 text-body">
          Cancel
        </Button>
        <Button
          type="submit"
          form={formId}
          variant={hasChanges ? 'default' : 'secondary'}
          disabled={busy || !hasChanges || summary.invalidIds.size > 0}
          className="min-h-12 min-w-0 flex-1 rounded-2xl px-3 text-body disabled:opacity-50"
        >
          {busy
            ? 'Saving…'
            : !hasChanges
              ? 'No changes'
              : `Save ${summary.changes.length} categor${summary.changes.length === 1 ? 'y' : 'ies'}`}
        </Button>
      </div>
    </div>
  );

  return (
    <Sheet
      open
      financialForm
      layout="tall"
      dirty={hasChanges}
      dismissible={!busy}
      onClose={onClose}
      title={`Plan ${monthName}`}
      headerContent={headerContent}
      footer={footer}
    >
      <form id={formId} onSubmit={handleSave} className="min-w-0">
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
          {fillNotice && (
            <div
              className="flex min-w-0 items-center justify-between gap-3 rounded-2xl py-1 pl-3.5 pr-1.5"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <span className="min-w-0 truncate text-caption font-semibold">{fillNotice}</span>
              <Button
                type="button"
                onClick={() => applyFill('reset')}
                className="shrink-0 rounded-xl px-2.5 text-caption font-semibold"
                style={{ color: 'var(--accent-text)' }}
              >
                Undo
              </Button>
            </div>
          )}

          {visibleGroups.map((g) => (
            <section key={g.id} className="flex min-w-0 flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2 pb-1">
                <h3 className="min-w-0 truncate text-label" style={muted}>{g.name}</h3>
                <span className="shrink-0 text-caption tabular-nums" style={muted}>
                  {compactMoney(summary.groupTotals[g.id] ?? 0)}
                </span>
              </div>

              <div className="flex min-w-0 flex-col">
                {g.categories.map((c, idx) => {
                  const raw = drafts[c.id] ?? centsToDraftInput(c.budgeted);
                  const parsed = summary.parsedById[c.id];
                  const invalid = summary.invalidIds.has(c.id);
                  const changed = parsed !== null && parsed !== c.budgeted;
                  const meta = referenceLine(c);
                  const isLast = visibleOrder[visibleOrder.length - 1] === c.id;

                  return (
                    <div
                      key={c.id}
                      className="flex min-w-0 items-center gap-3 py-2.5"
                      style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)' }}
                    >
                      <Tile colorKey={c.name} label={c.name} size={34} />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-body">{c.name}</span>
                          {c.carryover && <Repeat className="h-3.5 w-3.5 shrink-0" aria-label="Rolls over" style={muted} />}
                          {changed && (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              aria-label="Modified"
                              style={{ backgroundColor: 'var(--accent)' }}
                            />
                          )}
                        </div>
                        {meta && (
                          <span
                            className="truncate text-caption tabular-nums"
                            style={{ color: meta.negative ? 'var(--negative)' : 'var(--text-muted)' }}
                          >
                            {meta.text}
                          </span>
                        )}
                      </div>

                      <div className="w-[6.75rem] shrink-0">
                        <Input
                          ref={(el) => {
                            inputRefs.current[c.id] = el;
                          }}
                          aria-label={`${c.name} budget (${baseCurrency})`}
                          inputMode="decimal"
                          enterKeyHint={isLast ? 'done' : 'next'}
                          autoComplete="off"
                          placeholder="0.00"
                          value={raw}
                          onChange={(e) => setCategoryDraft(c.id, e.target.value)}
                          onFocus={(e) => {
                            setFocusedId(c.id);
                            e.target.select();
                          }}
                          onBlur={() => setFocusedId((cur) => (cur === c.id ? null : cur))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              focusNext(c.id);
                            }
                          }}
                          className="h-11 px-3 text-right tabular-nums"
                          style={{
                            borderColor: invalid
                              ? 'var(--negative)'
                              : changed
                                ? 'var(--accent-border)'
                                : 'var(--border-subtle)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </fieldset>
      </form>
    </Sheet>
  );
}
