import { useEffect, useMemo, useState } from 'react';
import type { BudgetCategory, BudgetMonthResponse } from '@shared/types';
import { apiFetch } from '../../lib/api';
import {
  buildInitialDrafts,
  centsToDraftInput,
  computePlanSummary,
  shortMonth,
  type BudgetReferences,
} from '../../lib/budgetPlanning';

export type PlanFillKind = 'copy-prev' | 'fill-empty-prev' | 'avg-spent' | 'reset' | 'zero-all';

interface UseMonthPlanOptions {
  data: BudgetMonthResponse;
  references: BudgetReferences;
  initialMode: 'current' | 'copy-prev';
  onClose: () => void;
  onSaved: (message: string) => void;
  onPartialSave?: () => void;
}

interface UndoSnapshot {
  drafts: Record<string, string>;
  notice: string;
}

function formatInvalidNames(names: string[]): string {
  if (names.length === 0) return 'Check the highlighted amounts.';
  if (names.length === 1) return `Check ${names[0]} — enter a valid amount.`;
  if (names.length === 2) return `Check ${names[0]} and ${names[1]} — enter valid amounts.`;
  return `Check ${names[0]}, ${names[1]}, and ${names.length - 2} more.`;
}

/**
 * Shared state engine for monthly budget planning (desktop inline mode + mobile sheet).
 * Owns live draft math, non-destructive bulk-fill undo snapshots, Clear-all confirmation,
 * and batch persistence to Actual.
 */
export function useMonthPlan({
  data,
  references,
  initialMode,
  onClose,
  onSaved,
  onPartialSave,
}: UseMonthPlanOptions) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => buildInitialDrafts(data, references, initialMode));
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(() =>
    initialMode === 'copy-prev' && references.prevMonth
      ? {
          drafts: buildInitialDrafts(data, references, 'current'),
          notice: `Prefilled from ${shortMonth(references.prevMonth)}`,
        }
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmZeroAll, setConfirmZeroAll] = useState(false);

  const expenseGroups = useMemo(
    () => data.groups.filter((g) => !g.isIncome && g.categories.length > 0),
    [data.groups],
  );
  const allExpenseCategories = useMemo(
    () => expenseGroups.flatMap((g) => g.categories),
    [expenseGroups],
  );
  const categoryById = useMemo(() => {
    const map = new Map<string, BudgetCategory>();
    for (const c of allExpenseCategories) map.set(c.id, c);
    return map;
  }, [allExpenseCategories]);

  const summary = useMemo(() => computePlanSummary(data, drafts), [data, drafts]);
  const prevMonth = references.prevMonth;
  const prevShort = prevMonth ? shortMonth(prevMonth) : null;

  const { prevTotalBudgeted, avgTotalSpent, emptyWithPrevCount, emptyWithPrevTotal } = useMemo(() => {
    let prevTotal = 0;
    let avgTotal = 0;
    let emptyPrev = 0;
    let emptyPrevSum = 0;
    for (const c of allExpenseCategories) {
      const ref = references.byCategory[c.id];
      const pb = ref?.prevBudgeted ?? 0;
      const avg = ref?.avgSpent && ref.avgSpent > 0 ? ref.avgSpent : 0;
      if (pb > 0) prevTotal += pb;
      if (avg > 0) avgTotal += avg;
      if ((summary.parsedById[c.id] ?? 0) === 0 && pb > 0) {
        emptyPrev += 1;
        emptyPrevSum += pb;
      }
    }
    return {
      prevTotalBudgeted: prevTotal,
      avgTotalSpent: avgTotal,
      emptyWithPrevCount: emptyPrev,
      emptyWithPrevTotal: emptyPrevSum,
    };
  }, [allExpenseCategories, references.byCategory, summary.parsedById]);

  const invalidNames = useMemo(() => {
    const names: string[] = [];
    for (const c of allExpenseCategories) {
      if (summary.invalidIds.has(c.id)) names.push(c.name);
    }
    return names;
  }, [allExpenseCategories, summary.invalidIds]);

  const firstInvalidId = useMemo(
    () => allExpenseCategories.find((c) => summary.invalidIds.has(c.id))?.id ?? null,
    [allExpenseCategories, summary.invalidIds],
  );

  const invalidMessage = useMemo(
    () => (summary.invalidIds.size > 0 ? formatInvalidNames(invalidNames) : null),
    [invalidNames, summary.invalidIds.size],
  );

  const hasChanges = summary.changes.length > 0;
  // Pool available to assign this month = original toBudget + original totalBudgeted.
  const assignablePool = data.toBudget + data.totalBudgeted;

  // Warn before accidental browser reload/close while edits are unsaved.
  useEffect(() => {
    if (!hasChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasChanges]);

  function setCategoryDraft(categoryId: string, value: string) {
    setDrafts((prev) => ({ ...prev, [categoryId]: value }));
    setUndoSnapshot(null);
    setError(null);
  }

  function revertCategory(categoryId: string) {
    const cat = categoryById.get(categoryId);
    if (!cat) return;
    setDrafts((prev) => ({ ...prev, [categoryId]: centsToDraftInput(cat.budgeted) }));
    setUndoSnapshot(null);
    setError(null);
  }

  function applyFill(kind: PlanFillKind) {
    setError(null);
    setConfirmZeroAll(false);
    const before = { ...drafts };

    if (kind === 'reset') {
      const next = buildInitialDrafts(data, references, 'current');
      setDrafts(next);
      setUndoSnapshot(hasChanges ? { drafts: before, notice: 'Reset unsaved changes' } : null);
      return;
    }
    if (kind === 'zero-all') {
      const next: Record<string, string> = {};
      for (const c of allExpenseCategories) next[c.id] = '';
      setDrafts(next);
      setUndoSnapshot({ drafts: before, notice: 'Cleared all amounts to 0' });
      return;
    }
    if (kind === 'copy-prev') {
      const next = buildInitialDrafts(data, references, 'copy-prev');
      setDrafts(next);
      setUndoSnapshot({ drafts: before, notice: prevShort ? `Filled from ${prevShort}` : 'Filled from last month' });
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
      if (filled > 0) {
        setDrafts(next);
        setUndoSnapshot({
          drafts: before,
          notice: `Filled ${filled} from ${prevShort ?? 'last month'}`,
        });
      }
      return;
    }
    if (kind === 'avg-spent') {
      const next: Record<string, string> = {};
      for (const c of allExpenseCategories) {
        const avg = references.byCategory[c.id]?.avgSpent;
        next[c.id] = centsToDraftInput(avg && avg > 0 ? avg : 0);
      }
      setDrafts(next);
      setUndoSnapshot({ drafts: before, notice: 'Filled from 3-month average spent' });
    }
  }

  function requestZeroAll() {
    if (summary.totalBudgeted === 0 || busy) return;
    setConfirmZeroAll(true);
  }

  function undoLastFill() {
    if (!undoSnapshot) return;
    setDrafts(undoSnapshot.drafts);
    setUndoSnapshot(null);
    setError(null);
  }

  async function save(onInvalidReveal?: (firstInvalidId: string) => void) {
    if (busy) return;
    if (summary.invalidIds.size > 0) {
      setError(invalidMessage ?? 'Fix the highlighted amounts before saving.');
      const firstInvalid = allExpenseCategories.find((c) => summary.invalidIds.has(c.id))?.id;
      if (firstInvalid) onInvalidReveal?.(firstInvalid);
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

  return {
    drafts,
    undoSnapshot,
    busy,
    error,
    confirmZeroAll,
    setConfirmZeroAll,
    expenseGroups,
    allExpenseCategories,
    categoryById,
    summary,
    prevMonth,
    prevShort,
    prevTotalBudgeted,
    avgTotalSpent,
    emptyWithPrevCount,
    emptyWithPrevTotal,
    invalidNames,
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
  };
}

export type MonthPlanState = ReturnType<typeof useMonthPlan>;
