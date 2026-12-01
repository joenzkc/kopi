import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Filter, Repeat, RotateCcw, Sparkles } from 'lucide-react';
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
 * Lets you draft the entire month with live "To budget", 1-tap copy/fill from last month
 * or 3-month averages, carried-in hints, and one batch save to Actual.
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
      setFillNotice(prevShort ? `Filled from ${prevShort} budget` : 'Filled from last month');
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
      if (filled > 0) setFillNotice(`Filled ${filled} unbudgeted categor${filled === 1 ? 'y' : 'ies'} from ${prevShort ?? 'last month'}`);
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

  function suggestionFor(c: BudgetCategory): { label: string; cents: number } | null {
    const current = summary.parsedById[c.id];
    const ref = references.byCategory[c.id];
    // Overspent: suggest covering the shortfall first.
    if (c.balance < 0) {
      const coverBudget = c.budgeted - c.balance;
      if (coverBudget > 0 && current !== coverBudget) {
        return { label: `Cover ${compactMoney(coverBudget)}`, cents: coverBudget };
      }
    }
    if (ref?.prevBudgeted && ref.prevBudgeted > 0 && current !== ref.prevBudgeted) {
      return { label: `${prevShort ?? 'Last'} ${compactMoney(ref.prevBudgeted)}`, cents: ref.prevBudgeted };
    }
    if (ref?.avgSpent && ref.avgSpent > 0 && current !== ref.avgSpent) {
      return { label: `Avg ${compactMoney(ref.avgSpent)}`, cents: ref.avgSpent };
    }
    return null;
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
  const formId = `plan-month-${data.month}`;

  const headerContent = (
    <div className="flex flex-col gap-3 pt-1">
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-caption" style={{ color: tb < 0 ? 'var(--negative)' : fullyBudgeted ? 'var(--positive)' : 'var(--text-muted)' }}>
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
            style={{ color: summary.changes.length > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}
          >
            {summary.changes.length > 0
              ? `${summary.changes.length} categor${summary.changes.length === 1 ? 'y' : 'ies'} changed`
              : summary.unbudgetedCount > 0
                ? `${summary.unbudgetedCount} unbudgeted`
                : 'No changes yet'}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showPrimaryCopy && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => applyFill('copy-prev')}
            className="flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-label"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" />
            Copy {prevShort}
          </Button>
        )}
        {showPrimaryFillEmpty && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => applyFill('fill-empty-prev')}
            className="flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-label"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            Fill empty ({emptyWithPrevCount})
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
              className="flex min-h-9 items-center gap-1 rounded-xl px-3 text-label"
            >
              <span>Quick fill</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            </Button>
          }
        />
        {showFilterChip && (
          <Button
            type="button"
            disabled={busy}
            aria-pressed={Boolean(unbudgetedFilter)}
            onClick={toggleUnbudgetedFilter}
            className="ml-auto flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-label transition-colors"
            style={
              unbudgetedFilter
                ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
            }
          >
            <Filter className="h-3.5 w-3.5 shrink-0" />
            <span>{unbudgetedFilter ? 'Unbudgeted only' : `Unbudgeted · ${summary.unbudgetedCount}`}</span>
          </Button>
        )}
      </div>
    </div>
  );

  const footer = (
    <div className="flex flex-col gap-2.5">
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
          variant="default"
          disabled={busy || summary.changes.length === 0 || summary.invalidIds.size > 0}
          className="min-h-12 min-w-0 flex-1 rounded-2xl px-3 text-body disabled:opacity-50"
        >
          {busy
            ? 'Saving…'
            : summary.changes.length === 0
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
      dirty={summary.changes.length > 0}
      dismissible={!busy}
      onClose={onClose}
      title={`Plan ${monthName}`}
      subtitle={`Assign money across categories (${baseCurrency})`}
      headerContent={headerContent}
      footer={footer}
    >
      <form id={formId} onSubmit={handleSave}>
        <fieldset disabled={busy} className="flex flex-col gap-5">
          {fillNotice && (
            <div
              className="flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <span className="text-caption font-semibold">{fillNotice}</span>
              <Button
                type="button"
                onClick={() => applyFill('reset')}
                className="min-h-8 shrink-0 rounded-lg px-2 text-caption font-semibold"
                style={{ color: 'var(--accent-text)' }}
              >
                Undo
              </Button>
            </div>
          )}

          {visibleGroups.map((g) => (
            <section key={g.id} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 px-0.5">
                <h3 className="text-label" style={muted}>{g.name}</h3>
                <span className="text-caption tabular-nums" style={muted}>
                  {compactMoney(summary.groupTotals[g.id] ?? 0)}
                </span>
              </div>

              <div className="flex flex-col rounded-2xl px-3" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                {g.categories.map((c, idx) => {
                  const raw = drafts[c.id] ?? centsToDraftInput(c.budgeted);
                  const parsed = summary.parsedById[c.id];
                  const invalid = summary.invalidIds.has(c.id);
                  const changed = parsed !== null && parsed !== c.budgeted;
                  const carryIn = categoryCarryIn(c);
                  const suggestion = suggestionFor(c);
                  const ref = references.byCategory[c.id];
                  const isLast = visibleOrder[visibleOrder.length - 1] === c.id;

                  const metaParts: string[] = [];
                  if (carryIn > 0) metaParts.push(`+${compactMoney(carryIn)} carried`);
                  else if (carryIn < 0) metaParts.push(`−${compactMoney(-carryIn)} carried`);
                  if (c.spent > 0) metaParts.push(`${compactMoney(c.spent)} spent`);
                  if (!suggestion && ref?.prevBudgeted && ref.prevBudgeted > 0 && parsed === ref.prevBudgeted) {
                    metaParts.push(`Matches ${prevShort ?? 'last mo'}`);
                  } else if (!suggestion && ref?.prevSpent && ref.prevSpent > 0) {
                    metaParts.push(`${prevShort ?? 'Last'} spent ${compactMoney(ref.prevSpent)}`);
                  }

                  return (
                    <div
                      key={c.id}
                      className="flex items-center gap-3 py-2.5"
                      style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)' }}
                    >
                      <Tile colorKey={c.name} label={c.name} size={32} />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center gap-1.5">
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
                        {metaParts.length > 0 && (
                          <span className="truncate text-caption tabular-nums" style={muted}>
                            {metaParts.join(' · ')}
                          </span>
                        )}
                        {suggestion && (
                          <Button
                            type="button"
                            onClick={() => setCategoryDraft(c.id, centsToDraftInput(suggestion.cents))}
                            className="mt-0.5 self-start rounded-lg px-2 py-1 text-caption font-semibold tabular-nums transition-colors"
                            style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--accent-text)' }}
                          >
                            Use {suggestion.label}
                          </Button>
                        )}
                      </div>

                      <div className="w-[7.25rem] shrink-0">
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
                          onFocus={(e) => e.target.select()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              focusNext(c.id);
                            }
                          }}
                          className="h-11 text-right tabular-nums"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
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
