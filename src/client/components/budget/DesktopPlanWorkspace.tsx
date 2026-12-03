import React, { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Copy,
  Ellipsis,
  Eye,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { BudgetCategory, BudgetHistoryResponse, BudgetMonthResponse } from '@shared/types';
import { useFinancialValues } from '../../lib/valueVisibility';
import {
  buildCategorySuggestions,
  categoryCarryIn,
  centsToDraftInput,
  type BudgetReferences,
} from '../../lib/budgetPlanning';
import { ConfirmDialog } from '../Sheet';
import { Tile } from '../Tile';
import { CategoryHistory } from './CategoryHistory';
import { ProgressBar } from './ProgressBar';
import type { MonthPlanState } from './useMonthPlan';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Alert } from '@client/components/ui/alert';
import { Menu, type MenuEntry } from '@client/components/ui/menu';

type PlanFilter = 'all' | 'unbudgeted' | 'overspent' | 'changed';

interface DesktopPlanWorkspaceProps {
  data: BudgetMonthResponse;
  monthName: string;
  baseCurrency: string;
  references: BudgetReferences;
  history: BudgetHistoryResponse | null;
  plan: MonthPlanState;
  active: boolean;
  monthNav: ReactNode;
  stale: boolean;
  /** External request to leave planning (e.g. clicking month arrows); triggers dirty confirmation when needed. */
  pendingAction: (() => void) | null;
  onClearPendingAction: () => void;
  onClose: () => void;
}

const muted = { color: 'var(--text-muted)' };
const secondary = { color: 'var(--text-secondary)' };

// Container-responsive columns:
// < 41rem (1280px–1419px): 4 cols (Category | Spent | Budgeted | Balance) so Category keeps >= 154px.
// >= 41rem (1440px+): 5 cols adding inline Quick fill pills.
const PLAN_COLS =
  'grid grid-cols-[minmax(0,1fr)_4.75rem_9.25rem_5.75rem] items-center gap-3 @min-[41rem]:grid-cols-[minmax(0,1.2fr)_4.75rem_minmax(9.5rem,1fr)_9.25rem_5.75rem]';

export function DesktopPlanWorkspace({
  data,
  monthName,
  baseCurrency,
  references,
  history,
  plan,
  active,
  monthNav,
  stale,
  pendingAction,
  onClearPendingAction,
  onClose,
}: DesktopPlanWorkspaceProps) {
  const { formatMoney, valuesHidden } = useFinancialValues();
  const money = useCallback((cents: number) => formatMoney(cents / 100, baseCurrency), [baseCurrency, formatMoney]);
  const compactMoney = useCallback(
    (cents: number) => formatMoney(cents / 100, baseCurrency, Math.abs(cents) >= 1_000_000),
    [baseCurrency, formatMoney],
  );
  const signed = useCallback((cents: number) => (cents < 0 ? `−${money(-cents)}` : money(cents)), [money]);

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
    assignablePool,
    setCategoryDraft,
    revertCategory,
    applyFill,
    requestZeroAll,
    undoLastFill,
    save,
  } = plan;

  const [filter, setFilter] = useState<PlanFilter>('all');
  // Snapshot category IDs when entering unbudgeted/overspent filter so rows stay put while typing.
  const [filterSnapshot, setFilterSnapshot] = useState<ReadonlySet<string> | null>(null);
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState<string | null>(() => allExpenseCategories[0]?.id ?? null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [valuesRevealed, setValuesRevealed] = useState(false);

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const errorSummaryId = useId();
  const formId = `desktop-plan-${data.month}`;

  // Move focus into the workspace on enter so keyboard focus isn't dropped to document.body.
  useEffect(() => {
    if (!active) return;
    backButtonRef.current?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const requestExit = useCallback(() => {
    if (busy) return;
    if (hasChanges) {
      setConfirmExit(true);
      return;
    }
    onClose();
  }, [busy, hasChanges, onClose]);

  const discardOpen = confirmExit || Boolean(pendingAction);
  const handleConfirmDiscard = () => {
    setConfirmExit(false);
    if (pendingAction) {
      const action = pendingAction;
      onClearPendingAction();
      action();
    } else {
      onClose();
    }
  };
  const handleDiscardOpenChange = (open: boolean) => {
    if (!open) {
      setConfirmExit(false);
      if (pendingAction) onClearPendingAction();
    }
  };

  function selectFilter(next: PlanFilter) {
    if (next === filter) {
      if (next !== 'all') {
        setFilter('all');
        setFilterSnapshot(null);
      }
      return;
    }
    setFilter(next);
    if (next === 'unbudgeted') {
      const ids = new Set<string>();
      for (const c of allExpenseCategories) {
        if ((summary.parsedById[c.id] ?? c.budgeted) === 0) ids.add(c.id);
      }
      setFilterSnapshot(ids);
    } else if (next === 'overspent') {
      const ids = new Set<string>();
      for (const c of allExpenseCategories) {
        if ((summary.projectedBalanceById[c.id] ?? c.balance) < 0) ids.add(c.id);
      }
      setFilterSnapshot(ids);
    } else {
      setFilterSnapshot(null);
    }
  }

  const changedIds = useMemo(() => new Set(summary.changes.map((ch) => ch.categoryId)), [summary.changes]);
  const query = search.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    return expenseGroups
      .map((g) => {
        const groupMatches = query.length > 0 && g.name.toLowerCase().includes(query);
        const categories = g.categories.filter((c) => {
          if (query.length > 0 && !groupMatches && !c.name.toLowerCase().includes(query)) return false;
          if (filter === 'changed') return changedIds.has(c.id);
          if ((filter === 'unbudgeted' || filter === 'overspent') && filterSnapshot) {
            return filterSnapshot.has(c.id);
          }
          return true;
        });
        return { ...g, categories };
      })
      .filter((g) => g.categories.length > 0);
  }, [changedIds, expenseGroups, filter, filterSnapshot, query]);

  const visibleOrder = useMemo(
    () => visibleGroups.flatMap((g) => g.categories.map((c) => c.id)),
    [visibleGroups],
  );

  const activeCategory = useMemo(() => {
    if (activeId) {
      const found = allExpenseCategories.find((c) => c.id === activeId);
      if (found) return found;
    }
    return visibleGroups[0]?.categories[0] ?? allExpenseCategories[0] ?? null;
  }, [activeId, allExpenseCategories, visibleGroups]);

  const activeParsed = activeCategory ? summary.parsedById[activeCategory.id] : null;
  const activeProjected = activeCategory
    ? (summary.projectedBalanceById[activeCategory.id] ?? activeCategory.balance)
    : 0;
  const activeChanged = Boolean(activeCategory && activeParsed !== null && activeParsed !== activeCategory.budgeted);
  const activeCarryIn = activeCategory ? categoryCarryIn(activeCategory) : 0;

  // Project live draft values onto the target month bar so CategoryHistory stays in sync with row math.
  const activeCategoryHistory = useMemo(() => {
    if (!history || !activeCategory) return undefined;
    return {
      months: history.months,
      points: history.months.map((m, i) => {
        if (m === data.month) {
          return {
            spent: activeCategory.spent,
            budgeted: activeParsed ?? activeCategory.budgeted,
            balance: activeProjected,
          };
        }
        return history.categories[activeCategory.id]?.[i] ?? null;
      }),
    };
  }, [activeCategory, activeParsed, activeProjected, data.month, history]);

  const activeSuggestions = useMemo(() => {
    if (!activeCategory) return [];
    return buildCategorySuggestions(
      activeCategory,
      references.byCategory[activeCategory.id],
      prevShort,
      activeProjected,
    );
  }, [activeCategory, activeProjected, prevShort, references.byCategory]);

  const focusCategoryInput = useCallback((id: string) => {
    setActiveId(id);
    const el = inputRefs.current[id];
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const revealAndFocusCategory = useCallback(
    (id: string) => {
      if (!visibleOrder.includes(id)) {
        setFilter('all');
        setFilterSnapshot(null);
        setSearch('');
        requestAnimationFrame(() => {
          focusCategoryInput(id);
        });
      } else {
        focusCategoryInput(id);
      }
    },
    [focusCategoryInput, visibleOrder],
  );

  function stepFocus(currentId: string, delta: 1 | -1) {
    const idx = visibleOrder.indexOf(currentId);
    if (idx < 0) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < visibleOrder.length) {
      focusCategoryInput(visibleOrder[nextIdx]);
    }
  }

  const triggerSave = useCallback(() => {
    if (busy) return;
    if (summary.invalidIds.size > 0) {
      void save(revealAndFocusCategory);
      return;
    }
    if (!hasChanges) return;
    void save(revealAndFocusCategory);
  }, [busy, hasChanges, revealAndFocusCategory, save, summary.invalidIds.size]);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    triggerSave();
  }

  // Workspace-level shortcuts gated on active tab and no open confirmation dialogs.
  useEffect(() => {
    if (!active) return;
    function onKeyDown(e: KeyboardEvent) {
      if (discardOpen || confirmZeroAll || busy || e.defaultPrevented) return;

      if (e.key === 'Escape') {
        if (document.activeElement === searchInputRef.current && search.length > 0) {
          e.preventDefault();
          setSearch('');
          return;
        }
        e.preventDefault();
        requestExit();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        triggerSave();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && undoSnapshot) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          undoLastFill();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, busy, confirmZeroAll, discardOpen, requestExit, search, triggerSave, undoLastFill, undoSnapshot]);

  const tb = summary.toBudget;
  const fullyBudgeted = tb === 0 && summary.totalBudgeted > 0;
  const assignRatio = assignablePool > 0 ? Math.min(1, Math.max(0, summary.totalBudgeted / assignablePool)) : tb < 0 ? 1 : 0;
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const saveShortcutLabel = isMac ? '⌘↵' : 'Ctrl+↵';

  // Primary bulk-fill button + "More fills…" menu so the right rail stays slim and never clips CategoryHistory.
  const primaryBulkFill = useMemo(() => {
    if (prevShort && emptyWithPrevCount > 0 && summary.totalBudgeted > 0) {
      return {
        label: `Fill ${emptyWithPrevCount} from ${prevShort}`,
        hint: compactMoney(emptyWithPrevTotal),
        icon: <Sparkles className="h-3.5 w-3.5 shrink-0" />,
        onClick: () => applyFill('fill-empty-prev'),
      };
    }
    if (prevShort && prevTotalBudgeted > 0) {
      return {
        label: `Copy ${prevShort} budget`,
        hint: compactMoney(prevTotalBudgeted),
        icon: <Copy className="h-3.5 w-3.5 shrink-0" />,
        onClick: () => applyFill('copy-prev'),
      };
    }
    if (avgTotalSpent > 0) {
      return {
        label: 'Use 3-month avg',
        hint: compactMoney(avgTotalSpent),
        icon: <Sparkles className="h-3.5 w-3.5 shrink-0" />,
        onClick: () => applyFill('avg-spent'),
      };
    }
    return null;
  }, [applyFill, avgTotalSpent, compactMoney, emptyWithPrevCount, emptyWithPrevTotal, prevShort, prevTotalBudgeted, summary.totalBudgeted]);

  const moreFillMenuItems: MenuEntry[] = [];
  if (prevShort && prevTotalBudgeted > 0) {
    moreFillMenuItems.push({
      label: `Copy ${prevShort} budget`,
      icon: <Copy />,
      hint: compactMoney(prevTotalBudgeted),
      onSelect: () => applyFill('copy-prev'),
    });
  }
  if (prevShort && emptyWithPrevCount > 0 && summary.totalBudgeted > 0) {
    moreFillMenuItems.push({
      label: `Fill ${emptyWithPrevCount} from ${prevShort}`,
      icon: <Sparkles />,
      hint: compactMoney(emptyWithPrevTotal),
      onSelect: () => applyFill('fill-empty-prev'),
    });
  }
  if (avgTotalSpent > 0) {
    moreFillMenuItems.push({
      label: 'Use 3-month avg spent',
      icon: <Sparkles />,
      hint: compactMoney(avgTotalSpent),
      onSelect: () => applyFill('avg-spent'),
    });
  }
  if (moreFillMenuItems.length > 0) {
    moreFillMenuItems.push({ type: 'separator' });
  }
  moreFillMenuItems.push(
    {
      label: 'Reset changes',
      icon: <RotateCcw />,
      disabled: !hasChanges,
      onSelect: () => applyFill('reset'),
    },
    {
      label: 'Clear all to 0',
      destructive: true,
      disabled: summary.totalBudgeted === 0,
      onSelect: requestZeroAll,
    },
  );

  const rowQuickFills = (c: BudgetCategory, changed: boolean) => {
    const projected = summary.projectedBalanceById[c.id] ?? c.balance;
    const parsed = summary.parsedById[c.id];
    const all = buildCategorySuggestions(c, references.byCategory[c.id], prevShort, projected);
    const picked = all
      .filter((s) => s.kind !== 'prev-spent')
      .slice(0, projected < 0 ? 2 : 1);
    if (picked.length === 0) {
      return <span className="text-caption" style={muted}>—</span>;
    }
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {picked.map((s) => {
          const isMatch = parsed === s.cents;
          const isCover = s.kind === 'cover' && projected < 0;
          // Reserve lime accent for unsaved changes; untouched matching chips stay quietly neutral.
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
              onFocus={() => setActiveId(c.id)}
              onClick={() => {
                setActiveId(c.id);
                setCategoryDraft(c.id, centsToDraftInput(s.cents));
              }}
              aria-label={`Set ${c.name} to ${s.label} (${compactMoney(s.cents)})`}
              className="inline-flex h-7 min-h-0 min-w-0 max-w-full items-center gap-1 rounded-lg px-2 text-caption font-medium tabular-nums transition-colors"
              style={pillStyle}
            >
              <span className="shrink-0">{s.label}</span>
              <span
                className="truncate"
                style={{
                  color: isMatch && changed
                    ? 'var(--accent-text)'
                    : isCover
                      ? 'var(--negative)'
                      : 'var(--text-muted)',
                }}
              >
                {compactMoney(s.cents)}
              </span>
            </Button>
          );
        })}
      </div>
    );
  };

  if (valuesHidden && !valuesRevealed) {
    return (
      <div className="flex flex-col gap-5">
        {monthNav}
        <div
          className="flex flex-col items-center gap-3 rounded-3xl border px-6 py-12 text-center"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <Eye className="h-6 w-6" style={muted} />
          <h2 className="text-heading">Plan {monthName}</h2>
          <p className="max-w-sm text-body" style={muted}>
            Financial values are hidden. Reveal this planning form to edit budget amounts.
          </p>
          <div className="flex gap-2.5 pt-1">
            <Button type="button" variant="secondary" onClick={requestExit} className="min-h-10 rounded-xl px-4 text-label">
              Back to budget
            </Button>
            <Button type="button" variant="default" onClick={() => setValuesRevealed(true)} className="min-h-10 rounded-xl px-4 text-label">
              Show values in this form
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_23rem] items-start gap-8">
      {/* Left column: Month nav + compact plan toolbar + live multi-column planning table */}
      <div className="flex min-w-0 flex-col gap-5">
        {monthNav}
        <div
          className="flex min-w-0 flex-col gap-4"
          style={{ opacity: stale ? 0.55 : 1, pointerEvents: stale ? 'none' : undefined, transition: 'opacity 150ms' }}
          aria-busy={stale || undefined}
        >
          {/* Compact header & filter bar */}
          <div className="flex flex-col gap-3 rounded-3xl px-5 py-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <Button
                  ref={backButtonRef}
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={requestExit}
                  aria-label="Back to budget"
                  className="flex h-9 min-h-0 w-9 min-w-0 shrink-0 items-center justify-center rounded-xl"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
                <h2 className="truncate text-heading">Plan {monthName}</h2>
              </div>

              {allExpenseCategories.length > 8 && (
                <div className="relative w-56 shrink-0">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={muted}
                  />
                  <Input
                    ref={searchInputRef}
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter categories…"
                    aria-label="Filter categories"
                    className="h-9 rounded-xl pl-8 pr-8 text-label"
                  />
                  {search && (
                    <Button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-1.5 top-1/2 flex h-6 min-h-0 w-6 min-w-0 -translate-y-1/2 items-center justify-center rounded-md"
                      style={muted}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Filter chips */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter planning categories">
              {(
                [
                  { id: 'all' as const, label: `All · ${allExpenseCategories.length}`, show: true },
                  {
                    id: 'unbudgeted' as const,
                    label: `Unbudgeted · ${summary.unbudgetedCount}`,
                    show: summary.unbudgetedCount > 0 || filter === 'unbudgeted',
                  },
                  {
                    id: 'overspent' as const,
                    label: `Overspent · ${summary.overspentCount}`,
                    show: summary.overspentCount > 0 || filter === 'overspent',
                  },
                  {
                    id: 'changed' as const,
                    label: `Changed · ${summary.changes.length}`,
                    show: hasChanges || filter === 'changed',
                  },
                ]
              )
                .filter((chip) => chip.show)
                .map((chip) => {
                  const isSelected = filter === chip.id;
                  return (
                    <Button
                      key={chip.id}
                      type="button"
                      disabled={busy}
                      aria-pressed={isSelected}
                      onClick={() => selectFilter(chip.id)}
                      className="flex h-8 min-h-0 min-w-0 items-center rounded-xl px-3 text-caption font-semibold tabular-nums transition-colors"
                      style={
                        isSelected
                          ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }
                          : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
                      }
                    >
                      {chip.label}
                    </Button>
                  );
                })}
            </div>
          </div>

          {/* Live multi-column table */}
          <form id={formId} onSubmit={handleFormSubmit} className="min-w-0">
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2">
              {visibleGroups.length === 0 ? (
                <div
                  className="flex flex-col items-center gap-3 rounded-3xl px-6 py-12 text-center"
                  style={{ backgroundColor: 'var(--bg-surface)' }}
                >
                  <p className="text-body" style={muted}>
                    {query
                      ? `No categories matching “${search.trim()}”.`
                      : filter === 'changed'
                        ? 'No categories changed yet.'
                        : filter === 'overspent'
                          ? 'No overspent categories.'
                          : 'Every category is budgeted.'}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setFilter('all');
                      setFilterSnapshot(null);
                      setSearch('');
                    }}
                    className="h-9 min-h-0 rounded-xl px-3.5 text-label"
                  >
                    Show all categories
                  </Button>
                </div>
              ) : (
                <div className="@container flex flex-col gap-2">
                  <div
                    aria-hidden="true"
                    className={`${PLAN_COLS} sticky top-0 z-10 px-4 py-1.5 text-caption`}
                    style={{ ...muted, backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <span>Category</span>
                    <span className="text-right">Spent</span>
                    <span className="hidden @min-[41rem]:block">Quick fill</span>
                    <span className="pr-8 text-right">Budgeted</span>
                    <span className="text-right">Balance</span>
                  </div>

                  <div className="flex flex-col gap-4">
                    {visibleGroups.map((g) => {
                      const groupBudgeted = summary.groupTotals[g.id] ?? 0;
                      const groupProjected = summary.groupProjectedBalances[g.id] ?? g.balance;
                      return (
                        <section
                          key={g.id}
                          aria-label={g.name}
                          className="flex flex-col overflow-hidden rounded-3xl"
                          style={{ backgroundColor: 'var(--bg-surface)' }}
                        >
                          <div className={`${PLAN_COLS} px-4 py-3`}>
                            <h3 className="truncate text-heading">{g.name}</h3>
                            <span className="text-right text-label tabular-nums" style={muted}>
                              <span className="sr-only">Spent </span>
                              {money(g.spent)}
                            </span>
                            <span aria-hidden="true" className="hidden @min-[41rem]:block" />
                            <span className="pr-8 text-right text-label tabular-nums" style={secondary}>
                              <span className="sr-only">Budgeted </span>
                              {money(groupBudgeted)}
                            </span>
                            <span
                              className="text-right text-label font-semibold tabular-nums"
                              style={{ color: groupProjected < 0 ? 'var(--negative)' : 'var(--text-muted)' }}
                            >
                              <span className="sr-only">Projected balance </span>
                              {signed(groupProjected)}
                            </span>
                          </div>

                          {g.categories.map((c) => {
                            const raw = drafts[c.id] ?? centsToDraftInput(c.budgeted);
                            const parsed = summary.parsedById[c.id];
                            const projected = summary.projectedBalanceById[c.id] ?? c.balance;
                            const invalid = summary.invalidIds.has(c.id);
                            const changed = parsed !== null && parsed !== c.budgeted;
                            const canRevert = changed || invalid;
                            const isActive = activeCategory?.id === c.id;
                            const carryIn = categoryCarryIn(c);

                            return (
                              <div
                                key={c.id}
                                onClick={() => setActiveId(c.id)}
                                className={`${PLAN_COLS} px-4 py-2 transition-colors duration-150 ${isActive ? '' : 'hover:bg-[var(--bg-hover)]'}`}
                                style={{
                                  borderTop: '1px solid var(--border-subtle)',
                                  backgroundColor: isActive ? 'var(--bg-hover)' : undefined,
                                }}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <Tile colorKey={c.name} label={c.name} size={30} />
                                  <div className="flex min-w-0 flex-col">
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
                                          title={`Was ${money(c.budgeted)}`}
                                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                                          style={{ backgroundColor: 'var(--accent)' }}
                                        />
                                      )}
                                    </div>
                                    {carryIn !== 0 && (
                                      <span className="truncate text-caption tabular-nums" style={muted}>
                                        {carryIn > 0
                                          ? `+${compactMoney(carryIn)} carried`
                                          : `−${compactMoney(-carryIn)} carried`}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <span
                                  className="text-right text-label tabular-nums"
                                  style={c.spent === 0 ? muted : secondary}
                                >
                                  {money(c.spent)}
                                </span>

                                <div className="hidden min-w-0 @min-[41rem]:block">{rowQuickFills(c, changed)}</div>

                                <div className="flex items-center justify-end gap-1.5">
                                  <Input
                                    ref={(el) => {
                                      inputRefs.current[c.id] = el;
                                    }}
                                    aria-label={`${c.name} budget (${baseCurrency})`}
                                    aria-invalid={invalid || undefined}
                                    aria-describedby={invalid ? errorSummaryId : undefined}
                                    inputMode="decimal"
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
                                    className="h-9 w-[7.25rem] rounded-xl px-2.5 text-right text-body tabular-nums"
                                    style={{
                                      borderColor: invalid
                                        ? 'var(--negative)'
                                        : changed
                                          ? 'var(--accent-border)'
                                          : 'var(--border-subtle)',
                                    }}
                                  />
                                  <div className="flex w-6 shrink-0 items-center justify-center">
                                    {canRevert && (
                                      <Button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => revertCategory(c.id)}
                                        aria-label={`Revert ${c.name} to ${money(c.budgeted)}`}
                                        title={`Revert to ${money(c.budgeted)}`}
                                        className="flex h-6 min-h-0 w-6 min-w-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-subtle)]"
                                        style={muted}
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                      </Button>
                                    )}
                                  </div>
                                </div>

                                <span
                                  className="text-right text-body font-semibold tabular-nums"
                                  style={{
                                    color:
                                      projected < 0
                                        ? 'var(--negative)'
                                        : projected === 0
                                          ? 'var(--text-muted)'
                                          : 'var(--text-primary)',
                                  }}
                                >
                                  {signed(projected)}
                                </span>
                              </div>
                            );
                          })}
                        </section>
                      );
                    })}
                  </div>
                </div>
              )}
            </fieldset>
          </form>
        </div>
      </div>

      {/* Right sticky rail: Live Plan Summary, Compact Quick Fill, Live CategoryHistory, and Save/Cancel Footer */}
      <aside
        aria-label={`Plan ${monthName} summary`}
        className="view-in sticky top-6 flex max-h-[calc(100dvh-6.5rem)] flex-col overflow-hidden rounded-3xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Pinned live summary */}
        <div className="flex shrink-0 flex-col gap-3 px-5 pb-4 pt-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
          <div className="flex flex-col gap-0.5" aria-live="polite" aria-atomic="true">
            <span
              className="text-label"
              style={{
                color: tb < 0 ? 'var(--negative)' : fullyBudgeted ? 'var(--positive)' : 'var(--text-muted)',
              }}
            >
              {tb < 0 ? 'Overbudgeted' : fullyBudgeted ? 'All budgeted' : 'To budget'}
            </span>
            <span
              className="text-display tabular-nums"
              style={{
                color: tb < 0 ? 'var(--negative)' : fullyBudgeted ? 'var(--positive)' : 'var(--text-primary)',
              }}
            >
              {money(Math.abs(tb))}
            </span>
          </div>

          {assignablePool > 0 && (
            <div className="flex flex-col gap-1.5">
              <ProgressBar
                ratio={assignRatio}
                color={tb < 0 ? 'var(--negative)' : 'var(--budget-ok)'}
                label="Assigned share of available funds"
              />
              <span className="text-caption tabular-nums" style={muted}>
                {compactMoney(summary.totalBudgeted)} assigned of {compactMoney(assignablePool)} available
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-caption tabular-nums">
            <span style={secondary}>{compactMoney(summary.totalBudgeted)} budgeted</span>
            <span style={hasChanges ? { color: 'var(--accent-text)' } : muted}>
              {hasChanges
                ? `${summary.changes.length} changed`
                : summary.unbudgetedCount > 0
                  ? `${summary.unbudgetedCount} unbudgeted`
                  : 'All assigned'}
            </span>
          </div>

          {/* Compact single-row bulk fill bar (1 primary action + More fills menu) */}
          <div className="flex items-center gap-2 pt-0.5">
            {primaryBulkFill && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={primaryBulkFill.onClick}
                className="flex h-9 min-h-0 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 text-label"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {primaryBulkFill.icon}
                  <span className="truncate">{primaryBulkFill.label}</span>
                </span>
                <span className="shrink-0 text-caption tabular-nums" style={muted}>
                  {primaryBulkFill.hint}
                </span>
              </Button>
            )}
            <Menu
              align="end"
              items={moreFillMenuItems}
              trigger={
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  aria-label="More fill options"
                  title="More fill options"
                  className={
                    primaryBulkFill
                      ? 'flex h-9 min-h-0 w-9 min-w-0 shrink-0 items-center justify-center rounded-xl'
                      : 'flex h-9 min-h-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-label'
                  }
                >
                  <Ellipsis className="h-4 w-4" />
                  {!primaryBulkFill && <span>More options</span>}
                </Button>
              }
            />
          </div>

          {/* Pinned undo banner — always visible, announced politely */}
          {undoSnapshot && (
            <div
              role="status"
              aria-live="polite"
              className="flex min-w-0 items-center justify-between gap-2 rounded-2xl py-1 pl-3 pr-1.5"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <span className="min-w-0 truncate text-caption font-semibold">{undoSnapshot.notice}</span>
              <Button
                type="button"
                disabled={busy}
                onClick={undoLastFill}
                className="h-7 min-h-0 min-w-0 shrink-0 rounded-xl px-2.5 text-caption font-semibold transition-colors hover:bg-black/10"
                style={{ color: 'var(--accent-text)' }}
              >
                Undo
              </Button>
            </div>
          )}
        </div>

        {/* Scrollable middle: Active Category Inspector + Live 6-Month CategoryHistory */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {activeCategory && (
            <section className="flex flex-col gap-3" aria-label={`${activeCategory.name} details`}>
              <div className="flex items-center gap-2.5">
                <Tile colorKey={activeCategory.name} label={activeCategory.name} size={30} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <h2 className="truncate text-body font-semibold">{activeCategory.name}</h2>
                  <span className="truncate text-caption tabular-nums" style={activeChanged ? { color: 'var(--accent-text)' } : muted}>
                    {activeChanged && activeParsed !== null
                      ? `${money(activeCategory.budgeted)} → ${money(activeParsed)}`
                      : activeCarryIn !== 0
                        ? `${activeCarryIn > 0 ? `+${money(activeCarryIn)}` : `−${money(-activeCarryIn)}`} carried in`
                        : `${money(activeCategory.spent)} spent · ${signed(activeProjected)} left`}
                  </span>
                </div>
              </div>

              {(activeSuggestions.length > 0 || (activeParsed !== null && activeParsed !== 0)) && (
                <div className="flex flex-wrap gap-1.5">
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
                        className="inline-flex h-8 min-h-0 min-w-0 items-center gap-1 rounded-xl px-2.5 text-caption font-semibold tabular-nums transition-colors"
                        style={chipStyle}
                      >
                        <span>{s.label}</span>
                        <span style={{ color: isMatch && activeChanged ? 'var(--accent-text)' : isCover ? 'var(--negative)' : 'var(--text-muted)' }}>
                          {compactMoney(s.cents)}
                        </span>
                      </Button>
                    );
                  })}
                  {activeParsed !== null && activeParsed !== 0 && (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => setCategoryDraft(activeCategory.id, '')}
                      className="inline-flex h-8 min-h-0 min-w-0 items-center rounded-xl px-2.5 text-caption font-semibold"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                    >
                      Clear
                    </Button>
                  )}
                </div>
              )}

              {activeCategoryHistory && (
                <CategoryHistory
                  months={activeCategoryHistory.months}
                  points={activeCategoryHistory.points}
                  baseCurrency={baseCurrency}
                />
              )}
            </section>
          )}
        </div>

        {/* Pinned save/cancel footer */}
        <div
          className="flex shrink-0 flex-col gap-2.5 px-5 pb-4 pt-3.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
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
                  onClick={() => revealAndFocusCategory(firstInvalidId)}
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

          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={requestExit}
              className="min-h-11 rounded-2xl px-4 text-label"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant={hasChanges ? 'default' : 'secondary'}
              disabled={busy || !hasChanges || summary.invalidIds.size > 0}
              className="min-h-11 min-w-0 flex-1 rounded-2xl px-3 text-label disabled:opacity-50"
            >
              {busy
                ? 'Saving…'
                : !hasChanges
                  ? 'No changes'
                  : `Save ${summary.changes.length} categor${summary.changes.length === 1 ? 'y' : 'ies'}`}
            </Button>
          </div>

          <p className="text-center text-caption" style={muted}>
            Enter or ↑↓ to move · {saveShortcutLabel} to save
          </p>
        </div>
      </aside>

      <ConfirmDialog
        open={discardOpen}
        onOpenChange={handleDiscardOpenChange}
        title="Discard changes?"
        description={`You have ${summary.changes.length} unsaved budget ${summary.changes.length === 1 ? 'change' : 'changes'}.`}
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        onConfirm={handleConfirmDiscard}
      />

      <ConfirmDialog
        open={confirmZeroAll}
        onOpenChange={setConfirmZeroAll}
        title="Clear all budgets to 0?"
        description="Every expense category will be set to 0. You can undo before saving."
        cancelLabel="Keep amounts"
        confirmLabel="Clear all"
        onConfirm={() => applyFill('zero-all')}
      />
    </div>
  );
}
