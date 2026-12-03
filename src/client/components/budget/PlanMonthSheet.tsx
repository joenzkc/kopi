import React, { useId, useMemo, useRef, useState } from 'react';
import { Copy, Ellipsis, Filter, Repeat, RotateCcw, Sparkles } from 'lucide-react';
import type { BudgetCategory, BudgetMonthResponse } from '@shared/types';
import { useFinancialValues } from '../../lib/valueVisibility';
import {
  buildCategorySuggestions,
  categoryCarryIn,
  centsToDraftInput,
  type BudgetReferences,
} from '../../lib/budgetPlanning';
import { ConfirmDialog, Sheet, type SheetFooterActions } from '../Sheet';
import { Tile } from '../Tile';
import type { MonthPlanState } from './useMonthPlan';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Alert } from '@client/components/ui/alert';
import { Menu, type MenuEntry } from '@client/components/ui/menu';

interface PlanMonthSheetProps {
  data: BudgetMonthResponse;
  monthName: string;
  baseCurrency: string;
  references: BudgetReferences;
  plan: MonthPlanState;
  onClose: () => void;
}

const muted = { color: 'var(--text-muted)' };

/**
 * Rapid month-level budget planner for phones (< 768px) and medium screens (768–1279px).
 * Desktop xl (1280px+) uses the inline DesktopPlanWorkspace directly on BudgetPage, sharing
 * the same lifted MonthPlanState so resizing/zooming across 1280px preserves every draft.
 */
export function PlanMonthSheet({
  data,
  monthName,
  baseCurrency,
  references,
  plan,
  onClose,
}: PlanMonthSheetProps) {
  const { formatMoney } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const compactMoney = (cents: number) => formatMoney(cents / 100, baseCurrency, Math.abs(cents) >= 1_000_000);

  const {
    drafts,
    undoSnapshot,
    busy,
    error,
    confirmZeroAll,
    setConfirmZeroAll,
    expenseGroups,
    allExpenseCategories,
    summary,
    prevShort,
    prevTotalBudgeted,
    avgTotalSpent,
    emptyWithPrevCount,
    emptyWithPrevTotal,
    firstInvalidId,
    invalidMessage,
    hasChanges,
    setCategoryDraft,
    revertCategory,
    applyFill,
    requestZeroAll,
    undoLastFill,
    save,
  } = plan;

  // Snapshot category ids when toggling "Unbudgeted" on so rows don't vanish mid-typing.
  const [unbudgetedFilter, setUnbudgetedFilter] = useState<ReadonlySet<string> | null>(null);
  // Track the last focused category without clearing on blur so keyboard Tab can reach the footer chips.
  const [activeId, setActiveId] = useState<string | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const errorSummaryId = useId();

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

  const activeCategory = useMemo(
    () => (activeId ? allExpenseCategories.find((c) => c.id === activeId) ?? null : null),
    [allExpenseCategories, activeId],
  );

  const activeSuggestions = useMemo(() => {
    if (!activeCategory) return [];
    return buildCategorySuggestions(
      activeCategory,
      references.byCategory[activeCategory.id],
      prevShort,
      summary.projectedBalanceById[activeCategory.id],
    );
  }, [activeCategory, prevShort, references.byCategory, summary.projectedBalanceById]);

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

  function stepFocus(currentId: string, delta: 1 | -1) {
    const idx = visibleOrder.indexOf(currentId);
    const nextIdx = idx + delta;
    if (idx >= 0 && nextIdx >= 0 && nextIdx < visibleOrder.length) {
      const nextInput = inputRefs.current[visibleOrder[nextIdx]];
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
        return;
      }
    }
    if (delta === 1) inputRefs.current[currentId]?.blur();
  }

  function revealAndFocusInvalid(id: string) {
    if (!visibleOrder.includes(id)) {
      setUnbudgetedFilter(null);
      requestAnimationFrame(() => {
        const el = inputRefs.current[id];
        el?.focus();
        el?.select();
      });
    } else {
      const el = inputRefs.current[id];
      el?.focus();
      el?.select();
    }
  }

  function triggerSave() {
    if (busy) return;
    if (summary.invalidIds.size > 0) {
      void save(revealAndFocusInvalid);
      return;
    }
    if (!hasChanges) return;
    void save(revealAndFocusInvalid);
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    triggerSave();
  }

  function referenceLine(c: BudgetCategory): { text: string; negative?: boolean } | null {
    const carryIn = categoryCarryIn(c);
    const ref = references.byCategory[c.id];
    const projected = summary.projectedBalanceById[c.id] ?? c.balance;
    const parsed = summary.parsedById[c.id];
    const changed = parsed !== null && parsed !== c.budgeted;
    const parts: string[] = [];

    if (projected < 0) {
      parts.push(`${compactMoney(-projected)} over`);
    } else if (changed && c.balance < 0) {
      parts.push(`${compactMoney(projected)} left`);
    } else if (carryIn > 0) {
      parts.push(`+${compactMoney(carryIn)} carried`);
    } else if (carryIn < 0) {
      parts.push(`−${compactMoney(-carryIn)} carried`);
    }

    // Keep current-month spending visible alongside prior-month reference when nothing else leads.
    if (c.spent > 0 && projected >= 0 && parts.length === 0) {
      parts.push(`${compactMoney(c.spent)} spent`);
    }

    if (ref?.prevBudgeted && ref.prevBudgeted > 0) {
      parts.push(`${prevShort ?? 'Last'} ${compactMoney(ref.prevBudgeted)}`);
    } else if (ref?.avgSpent && ref.avgSpent > 0) {
      parts.push(`Avg ${compactMoney(ref.avgSpent)}`);
    } else if (c.spent > 0 && parts.length === 0) {
      parts.push(`${compactMoney(c.spent)} spent`);
    }

    if (parts.length === 0) return null;
    return { text: parts.join(' · '), negative: projected < 0 };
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
      label: `Fill ${emptyWithPrevCount} from ${prevShort}`,
      icon: <Sparkles />,
      hint: compactMoney(emptyWithPrevTotal),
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
      onSelect: requestZeroAll,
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
    <div className="flex min-w-0 flex-col gap-3 pt-1">
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col" aria-live="polite" aria-atomic="true">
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

      <div className="flex min-w-0 flex-wrap items-center gap-2">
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
            <span>Fill {emptyWithPrevCount} from {prevShort}</span>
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
            className="ml-auto flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-label tabular-nums transition-colors"
            style={
              unbudgetedFilter
                ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
            }
          >
            <Filter className="h-3.5 w-3.5 shrink-0" />
            <span>
              {summary.unbudgetedCount > 0 ? `Unbudgeted · ${summary.unbudgetedCount}` : 'Unbudgeted'}
            </span>
          </Button>
        )}
      </div>

      {/* Pinned undo banner — stays visible even while scrolled down */}
      {undoSnapshot && (
        <div
          role="status"
          aria-live="polite"
          className="flex min-w-0 items-center justify-between gap-3 rounded-2xl py-1 pl-3.5 pr-1.5"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
        >
          <span className="min-w-0 truncate text-caption font-semibold">{undoSnapshot.notice}</span>
          <Button
            type="button"
            disabled={busy}
            onClick={undoLastFill}
            className="min-h-8 shrink-0 rounded-xl px-2.5 text-caption font-semibold"
            style={{ color: 'var(--accent-text)' }}
          >
            Undo
          </Button>
        </div>
      )}
    </div>
  );

  const activeParsed = activeCategory ? summary.parsedById[activeCategory.id] : null;
  const activeProjected = activeCategory
    ? (summary.projectedBalanceById[activeCategory.id] ?? activeCategory.balance)
    : 0;
  const activeChanged = Boolean(activeCategory && activeParsed !== null && activeParsed !== activeCategory.budgeted);
  const activeInvalid = Boolean(activeCategory && summary.invalidIds.has(activeCategory.id));
  const showActiveAccessory = Boolean(
    activeCategory && (activeSuggestions.length > 0 || activeChanged || activeInvalid || (activeParsed !== null && activeParsed !== 0)),
  );

  const renderFooter = ({ requestClose }: SheetFooterActions) => (
    <div className="flex min-w-0 flex-col gap-2.5">
      {/* Touch/phone quick-fill strip — stays mounted across blur so Tab can reach it, with trailing scroll fade */}
      {showActiveAccessory && activeCategory && (
        <div
          aria-label={`Quick fill for ${activeCategory.name}`}
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 pr-5 md:hidden"
          style={{
            WebkitMaskImage: 'linear-gradient(to right, black 88%, transparent)',
            maskImage: 'linear-gradient(to right, black 88%, transparent)',
          }}
        >
          <span className="shrink-0 text-caption font-semibold" style={muted}>
            {activeCategory.name}:
          </span>
          {activeSuggestions.map((s) => {
            const isMatch = activeParsed === s.cents;
            const isCover = s.kind === 'cover' && activeProjected < 0;
            const chipStyle = isMatch && activeChanged
              ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
              : isCover
                ? { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
                : isMatch
                  ? { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)', boxShadow: 'inset 0 0 0 1px var(--border-strong)' }
                  : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' };
            return (
              <Button
                key={s.kind}
                type="button"
                disabled={busy}
                onClick={() => setCategoryDraft(activeCategory.id, centsToDraftInput(s.cents))}
                className="flex min-h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-caption font-semibold tabular-nums transition-colors"
                style={chipStyle}
              >
                <span>{s.label}</span>
                <span style={{ color: isMatch && activeChanged ? 'var(--accent-text)' : isCover ? 'var(--negative)' : 'var(--text-muted)' }}>
                  {compactMoney(s.cents)}
                </span>
              </Button>
            );
          })}
          {(activeChanged || activeInvalid) && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => revertCategory(activeCategory.id)}
              className="flex min-h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-caption font-semibold"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="h-3 w-3" />
              <span>Revert</span>
            </Button>
          )}
          {activeParsed !== null && activeParsed !== 0 && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => setCategoryDraft(activeCategory.id, '')}
              className="flex min-h-9 shrink-0 items-center rounded-xl px-2.5 text-caption font-semibold"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
            >
              Clear
            </Button>
          )}
        </div>
      )}
      {error && (
        <Alert id={errorSummaryId} as="p" variant="destructive">
          {error}
        </Alert>
      )}
      {!error && invalidMessage && (
        <div id={errorSummaryId} role="alert" className="flex items-center justify-between gap-2 text-caption" style={{ color: 'var(--negative)' }}>
          <span className="min-w-0">{invalidMessage}</span>
          {firstInvalidId && !visibleOrder.includes(firstInvalidId) && (
            <Button
              type="button"
              onClick={() => revealAndFocusInvalid(firstInvalidId)}
              className="min-h-0 min-w-0 shrink-0 rounded-md px-1.5 py-0.5 text-caption font-semibold underline"
              style={{ color: 'var(--negative)' }}
            >
              Show
            </Button>
          )}
        </div>
      )}
      {!error && !invalidMessage && tb < 0 && (
        <p className="text-caption tabular-nums" style={{ color: 'var(--warning)' }}>
          Overbudgeted by {money(-tb)}. You can still save and adjust later.
        </p>
      )}
      <div className="flex gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={requestClose}
          className="min-h-12 rounded-2xl px-5 text-body"
        >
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
    <>
      <Sheet
        open
        financialForm
        layout="tall"
        size="wide"
        dirty={hasChanges}
        dismissible={!busy}
        onClose={onClose}
        title={`Plan ${monthName}`}
        headerContent={headerContent}
        footer={renderFooter}
      >
        <form id={formId} onSubmit={handleSave} className="min-w-0">
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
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
                    const projected = summary.projectedBalanceById[c.id] ?? c.balance;
                    const invalid = summary.invalidIds.has(c.id);
                    const changed = parsed !== null && parsed !== c.budgeted;
                    const meta = referenceLine(c);
                    const isLast = visibleOrder[visibleOrder.length - 1] === c.id;
                    const rowSuggestions = buildCategorySuggestions(
                      c,
                      references.byCategory[c.id],
                      prevShort,
                      projected,
                    )
                      .filter((s) => s.kind !== 'prev-spent')
                      .slice(0, projected < 0 ? 2 : 1);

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
                            {c.carryover && (
                              <span title="Carries balance over to next month" className="inline-flex shrink-0">
                                <Repeat role="img" className="h-3.5 w-3.5" aria-label="Rolls over" style={muted} />
                              </span>
                            )}
                            {changed && (
                              <span
                                role="img"
                                aria-label="Modified"
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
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

                        {/* Medium viewports (768–1279px): inline keyboard-accessible quick-fill pills */}
                        {rowSuggestions.length > 0 && (
                          <div className="hidden shrink-0 items-center gap-1.5 md:flex">
                            {rowSuggestions.map((s) => {
                              const isMatch = parsed === s.cents;
                              const isCover = s.kind === 'cover' && projected < 0;
                              const pillStyle = isMatch && changed
                                ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                                : isCover
                                  ? { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
                                  : isMatch
                                    ? { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)', boxShadow: 'inset 0 0 0 1px var(--border-strong)' }
                                    : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
                              return (
                                <Button
                                  key={s.kind}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setCategoryDraft(c.id, centsToDraftInput(s.cents))}
                                  aria-label={`Set ${c.name} to ${s.label} (${compactMoney(s.cents)})`}
                                  className="inline-flex h-8 min-h-0 min-w-0 items-center gap-1 rounded-lg px-2 text-caption font-medium tabular-nums transition-colors"
                                  style={pillStyle}
                                >
                                  <span>{s.label}</span>
                                  <span style={{ color: isMatch && changed ? 'var(--accent-text)' : isCover ? 'var(--negative)' : 'var(--text-muted)' }}>
                                    {compactMoney(s.cents)}
                                  </span>
                                </Button>
                              );
                            })}
                          </div>
                        )}

                        <div className="w-[6.75rem] shrink-0 md:w-[7.5rem]">
                          <Input
                            ref={(el) => {
                              inputRefs.current[c.id] = el;
                            }}
                            aria-label={`${c.name} budget (${baseCurrency})`}
                            aria-invalid={invalid || undefined}
                            aria-describedby={invalid ? errorSummaryId : undefined}
                            inputMode="decimal"
                            enterKeyHint={isLast ? 'done' : 'next'}
                            autoComplete="off"
                            placeholder="0.00"
                            value={raw}
                            onChange={(e) => setCategoryDraft(c.id, e.target.value)}
                            onFocus={(e) => {
                              setActiveId(c.id);
                              e.target.select();
                            }}
                            onKeyDown={(e) => {
                              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                e.preventDefault();
                                triggerSave();
                                return;
                              }
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                stepFocus(c.id, e.shiftKey ? -1 : 1);
                                return;
                              }
                              if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                stepFocus(c.id, 1);
                                return;
                              }
                              if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                stepFocus(c.id, -1);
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

      <ConfirmDialog
        open={confirmZeroAll}
        onOpenChange={setConfirmZeroAll}
        title="Clear all budgets to 0?"
        description="Every expense category will be set to 0. You can undo before saving."
        cancelLabel="Keep amounts"
        confirmLabel="Clear all"
        onConfirm={() => applyFill('zero-all')}
      />
    </>
  );
}
