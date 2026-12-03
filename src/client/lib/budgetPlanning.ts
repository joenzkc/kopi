import type { BudgetCategory, BudgetHistoryResponse, BudgetMonthResponse } from '@shared/types';
import { parseAmountCents } from './amount';

export const MAX_BUDGET_CENTS = 100_000_000_00;

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function shortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-SG', { month: 'short' });
}

/** Empty string for zero so mobile users can type straight into an unbudgeted row without backspacing "0.00". */
export function centsToDraftInput(cents: number): string {
  if (cents === 0) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** Parses a draft budget input into cents; blank means 0. Returns null for invalid or out-of-range text. */
export function parseDraftCents(input: string): number | null {
  if (!input.trim()) return 0;
  const cents = parseAmountCents(input);
  if (cents === null || Math.abs(cents) > MAX_BUDGET_CENTS) return null;
  return cents;
}

/** Money carried into the month from earlier months (positive rollover or negative carryover). */
export function categoryCarryIn(category: Pick<BudgetCategory, 'budgeted' | 'spent' | 'balance'>): number {
  return category.balance + category.spent - category.budgeted;
}

/** Live projected end-of-month balance given a draft budget amount in cents. */
export function projectedCategoryBalance(
  category: Pick<BudgetCategory, 'budgeted' | 'balance'>,
  draftCents: number | null | undefined,
): number {
  const effective = draftCents === null || draftCents === undefined ? category.budgeted : draftCents;
  return category.balance + (effective - category.budgeted);
}

export interface CategorySuggestion {
  kind: 'cover' | 'prev-budgeted' | 'prev-spent' | 'avg-spent';
  label: string;
  cents: number;
}

/** Deduplicated quick-fill suggestions for one category (overspend cover, last month, 3-month avg). */
export function buildCategorySuggestions(
  category: Pick<BudgetCategory, 'budgeted' | 'balance'>,
  ref: CategoryReference | undefined,
  prevShort: string | null,
  projectedBalance?: number,
): CategorySuggestion[] {
  const items: CategorySuggestion[] = [];
  const seen = new Set<number>();
  const add = (kind: CategorySuggestion['kind'], label: string, cents: number | null | undefined) => {
    if (cents === null || cents === undefined || cents <= 0 || seen.has(cents)) return;
    seen.add(cents);
    items.push({ kind, label, cents });
  };
  const liveBalance = projectedBalance ?? category.balance;
  if (liveBalance < 0) {
    add('cover', 'Cover', category.budgeted - category.balance);
  }
  if (ref) {
    add('prev-budgeted', prevShort ?? 'Last mo', ref.prevBudgeted);
    add('prev-spent', `Spent ${prevShort ?? 'last'}`, ref.prevSpent);
    add('avg-spent', '3-mo avg', ref.avgSpent);
  }
  return items;
}

export interface CategoryReference {
  prevMonth: string | null;
  prevBudgeted: number | null;
  prevSpent: number | null;
  avgSpent: number | null;
  avgBudgeted: number | null;
  avgMonthCount: number;
}

export interface BudgetReferences {
  prevMonth: string | null;
  byCategory: Record<string, CategoryReference>;
}

/** Extracts last month's numbers and 3-month prior averages from budget history for a target month. */
export function buildBudgetReferences(month: string, history: BudgetHistoryResponse | null): BudgetReferences {
  if (!history || history.months.length === 0) {
    return { prevMonth: null, byCategory: {} };
  }

  const expectedPrev = shiftMonth(month, -1);
  const prevIdx = history.months.indexOf(expectedPrev);
  const prevMonth = prevIdx >= 0 ? expectedPrev : null;

  // Up to 3 most recent months strictly before `month` for averages.
  const priorIndices: number[] = [];
  for (let i = 0; i < history.months.length; i++) {
    if (history.months[i] < month) priorIndices.push(i);
  }
  const avgIndices = priorIndices.slice(-3);

  const byCategory: Record<string, CategoryReference> = {};
  for (const [id, points] of Object.entries(history.categories)) {
    const prevPoint = prevIdx >= 0 ? (points[prevIdx] ?? null) : null;
    const priorPoints = avgIndices
      .map((idx) => points[idx] ?? null)
      .filter((p): p is NonNullable<typeof p> => p !== null);

    const avgMonthCount = priorPoints.length;
    const avgSpent = avgMonthCount > 0
      ? Math.round(priorPoints.reduce((sum, p) => sum + p.spent, 0) / avgMonthCount)
      : null;
    const avgBudgeted = avgMonthCount > 0
      ? Math.round(priorPoints.reduce((sum, p) => sum + p.budgeted, 0) / avgMonthCount)
      : null;

    byCategory[id] = {
      prevMonth,
      prevBudgeted: prevPoint ? prevPoint.budgeted : null,
      prevSpent: prevPoint ? prevPoint.spent : null,
      avgSpent,
      avgBudgeted,
      avgMonthCount,
    };
  }

  return { prevMonth, byCategory };
}

export interface PlanSummary {
  parsedById: Record<string, number | null>;
  projectedBalanceById: Record<string, number>;
  invalidIds: ReadonlySet<string>;
  changes: Array<{ categoryId: string; budgeted: number }>;
  totalBudgeted: number;
  totalProjectedBalance: number;
  toBudget: number;
  unbudgetedCount: number;
  overspentCount: number;
  groupTotals: Record<string, number>;
  groupProjectedBalances: Record<string, number>;
}

/** Builds initial draft map from current month values, or prefilled from a fill mode. */
export function buildInitialDrafts(
  data: BudgetMonthResponse,
  references: BudgetReferences,
  mode: 'current' | 'copy-prev',
): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const g of data.groups) {
    if (g.isIncome) continue;
    for (const c of g.categories) {
      if (mode === 'copy-prev') {
        const prev = references.byCategory[c.id]?.prevBudgeted;
        drafts[c.id] = centsToDraftInput(prev !== null && prev !== undefined ? prev : c.budgeted);
      } else {
        drafts[c.id] = centsToDraftInput(c.budgeted);
      }
    }
  }
  return drafts;
}

/** Live totals, projected balances, and diff for the mobile/desktop month planner. */
export function computePlanSummary(data: BudgetMonthResponse, drafts: Record<string, string>): PlanSummary {
  const parsedById: Record<string, number | null> = {};
  const projectedBalanceById: Record<string, number> = {};
  const invalidIds = new Set<string>();
  const changes: Array<{ categoryId: string; budgeted: number }> = [];
  const groupTotals: Record<string, number> = {};
  const groupProjectedBalances: Record<string, number> = {};

  let totalBudgeted = 0;
  let totalProjectedBalance = 0;
  let delta = 0;
  let unbudgetedCount = 0;
  let overspentCount = 0;

  for (const g of data.groups) {
    if (g.isIncome) continue;
    let groupTotal = 0;
    let groupProjected = 0;
    for (const c of g.categories) {
      const raw = drafts[c.id] ?? centsToDraftInput(c.budgeted);
      const parsed = parseDraftCents(raw);
      parsedById[c.id] = parsed;
      const projected = projectedCategoryBalance(c, parsed);
      projectedBalanceById[c.id] = projected;
      groupProjected += projected;
      totalProjectedBalance += projected;
      if (projected < 0) overspentCount += 1;

      if (parsed === null) {
        invalidIds.add(c.id);
        totalBudgeted += c.budgeted;
        groupTotal += c.budgeted;
        if (c.budgeted === 0) unbudgetedCount += 1;
      } else {
        totalBudgeted += parsed;
        groupTotal += parsed;
        delta += parsed - c.budgeted;
        if (parsed === 0) unbudgetedCount += 1;
        if (parsed !== c.budgeted) {
          changes.push({ categoryId: c.id, budgeted: parsed });
        }
      }
    }
    groupTotals[g.id] = groupTotal;
    groupProjectedBalances[g.id] = groupProjected;
  }

  return {
    parsedById,
    projectedBalanceById,
    invalidIds,
    changes,
    totalBudgeted,
    totalProjectedBalance,
    toBudget: data.toBudget - delta,
    unbudgetedCount,
    overspentCount,
    groupTotals,
    groupProjectedBalances,
  };
}
