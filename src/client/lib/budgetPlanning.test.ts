import { expect, test } from 'bun:test';
import type { BudgetHistoryResponse, BudgetMonthResponse } from '@shared/types';
import {
  buildBudgetReferences,
  buildCategorySuggestions,
  buildInitialDrafts,
  categoryCarryIn,
  centsToDraftInput,
  computePlanSummary,
  parseDraftCents,
  projectedCategoryBalance,
} from './budgetPlanning';

const sampleMonth: BudgetMonthResponse = {
  month: '2026-12',
  months: ['2026-09', '2026-10', '2026-11', '2026-12'],
  toBudget: 100000,
  totalBudgeted: 0,
  totalSpent: 0,
  totalBalance: 22500,
  totalIncome: 0,
  overspentCount: 0,
  groups: [
    {
      id: 'g-essentials',
      name: 'Essentials',
      isIncome: false,
      budgeted: 0,
      spent: 0,
      balance: 0,
      received: 0,
      categories: [
        { id: 'c-food', name: 'Food', budgeted: 0, spent: 0, balance: 0, carryover: false },
        { id: 'c-transport', name: 'Transport', budgeted: 0, spent: 0, balance: 0, carryover: false },
      ],
    },
    {
      id: 'g-lifestyle',
      name: 'Lifestyle',
      isIncome: false,
      budgeted: 0,
      spent: 0,
      balance: 22500,
      received: 0,
      categories: [
        { id: 'c-shopping', name: 'Shopping', budgeted: 0, spent: 0, balance: 22500, carryover: false },
      ],
    },
    {
      id: 'g-income',
      name: 'Income',
      isIncome: true,
      budgeted: 0,
      spent: 0,
      balance: 0,
      received: 0,
      categories: [
        { id: 'c-salary', name: 'Salary', budgeted: 0, spent: 0, balance: 0, carryover: false },
      ],
    },
  ],
};

const sampleHistory: BudgetHistoryResponse = {
  months: ['2026-09', '2026-10', '2026-11', '2026-12'],
  categories: {
    'c-food': [
      { budgeted: 30000, spent: 28000, balance: 2000 },
      { budgeted: 35000, spent: 34000, balance: 1000 },
      { budgeted: 40000, spent: 38000, balance: 2000 },
      { budgeted: 0, spent: 0, balance: 0 },
    ],
    'c-transport': [
      { budgeted: 10000, spent: 9000, balance: 1000 },
      { budgeted: 12000, spent: 12000, balance: 0 },
      { budgeted: 12000, spent: 11000, balance: 1000 },
      { budgeted: 0, spent: 0, balance: 0 },
    ],
    'c-shopping': [
      null,
      { budgeted: 20000, spent: 10000, balance: 10000 },
      { budgeted: 25000, spent: 12500, balance: 22500 },
      { budgeted: 0, spent: 0, balance: 22500 },
    ],
  },
};

test('centsToDraftInput and parseDraftCents handle blank, whole, decimal, and invalid amounts', () => {
  expect(centsToDraftInput(0)).toBe('');
  expect(centsToDraftInput(25000)).toBe('250');
  expect(centsToDraftInput(25050)).toBe('250.50');
  expect(parseDraftCents('')).toBe(0);
  expect(parseDraftCents('   ')).toBe(0);
  expect(parseDraftCents('400')).toBe(40000);
  expect(parseDraftCents('12.34')).toBe(1234);
  expect(parseDraftCents('12..34')).toBeNull();
  expect(parseDraftCents('abc')).toBeNull();
});

test('categoryCarryIn computes carried-in balance independent of this month activity', () => {
  expect(categoryCarryIn({ budgeted: 0, spent: 0, balance: 22500 })).toBe(22500);
  expect(categoryCarryIn({ budgeted: 20000, spent: 39919, balance: -15202 })).toBe(4717);
  expect(categoryCarryIn({ budgeted: 12000, spent: 4230, balance: 7770 })).toBe(0);
});

test('buildBudgetReferences extracts prior month and 3-month averages excluding target month', () => {
  const refs = buildBudgetReferences('2026-12', sampleHistory);
  expect(refs.prevMonth).toBe('2026-11');
  expect(refs.byCategory['c-food']).toEqual({
    prevMonth: '2026-11',
    prevBudgeted: 40000,
    prevSpent: 38000,
    avgSpent: 33333,
    avgBudgeted: 35000,
    avgMonthCount: 3,
  });
  expect(refs.byCategory['c-shopping']).toEqual({
    prevMonth: '2026-11',
    prevBudgeted: 25000,
    prevSpent: 12500,
    avgSpent: 11250,
    avgBudgeted: 22500,
    avgMonthCount: 2,
  });
});

test('buildInitialDrafts copy-prev and computePlanSummary track live To budget and diff', () => {
  const refs = buildBudgetReferences('2026-12', sampleHistory);
  const drafts = buildInitialDrafts(sampleMonth, refs, 'copy-prev');
  expect(drafts).toEqual({
    'c-food': '400',
    'c-transport': '120',
    'c-shopping': '250',
  });

  const summary = computePlanSummary(sampleMonth, drafts);
  expect(summary.totalBudgeted).toBe(77000);
  expect(summary.toBudget).toBe(23000);
  expect(summary.unbudgetedCount).toBe(0);
  expect(summary.invalidIds.size).toBe(0);
  expect(summary.groupTotals).toEqual({ 'g-essentials': 52000, 'g-lifestyle': 25000 });
  expect(summary.changes).toEqual([
    { categoryId: 'c-food', budgeted: 40000 },
    { categoryId: 'c-transport', budgeted: 12000 },
    { categoryId: 'c-shopping', budgeted: 25000 },
  ]);
});

test('computePlanSummary flags invalid entries without corrupting live totals', () => {
  const summary = computePlanSummary(sampleMonth, {
    'c-food': '300',
    'c-transport': 'bad',
    'c-shopping': '',
  });
  expect(summary.invalidIds.has('c-transport')).toBe(true);
  expect(summary.totalBudgeted).toBe(30000);
  expect(summary.toBudget).toBe(70000);
  expect(summary.unbudgetedCount).toBe(2);
  expect(summary.changes).toEqual([{ categoryId: 'c-food', budgeted: 30000 }]);
});

test('projectedCategoryBalance and computePlanSummary update overspend live as drafts change', () => {
  const overspentMonth: BudgetMonthResponse = {
    ...sampleMonth,
    overspentCount: 1,
    groups: [
      {
        ...sampleMonth.groups[0],
        spent: 1030,
        balance: -1030,
        categories: [
          { id: 'c-food', name: 'Food', budgeted: 0, spent: 1030, balance: -1030, carryover: false },
          { id: 'c-transport', name: 'Transport', budgeted: 20000, spent: 5000, balance: 15000, carryover: true },
        ],
      },
    ],
  };

  expect(projectedCategoryBalance({ budgeted: 0, balance: -1030 }, 50000)).toBe(48970);
  expect(projectedCategoryBalance({ budgeted: 0, balance: -1030 }, null)).toBe(-1030);

  const before = computePlanSummary(overspentMonth, { 'c-food': '', 'c-transport': '200' });
  expect(before.overspentCount).toBe(1);
  expect(before.projectedBalanceById['c-food']).toBe(-1030);

  const after = computePlanSummary(overspentMonth, { 'c-food': '500', 'c-transport': '200' });
  expect(after.overspentCount).toBe(0);
  expect(after.projectedBalanceById['c-food']).toBe(48970);
  expect(after.groupProjectedBalances['g-essentials']).toBe(63970);
  expect(after.totalProjectedBalance).toBe(63970);
});

test('buildCategorySuggestions includes Cover for overspent categories and deduplicates values', () => {
  const refs = buildBudgetReferences('2026-12', sampleHistory);
  const suggestions = buildCategorySuggestions(
    { budgeted: 0, balance: -1030 },
    refs.byCategory['c-food'],
    'Nov',
    -1030,
  );
  expect(suggestions).toEqual([
    { kind: 'cover', label: 'Cover', cents: 1030 },
    { kind: 'prev-budgeted', label: 'Nov', cents: 40000 },
    { kind: 'prev-spent', label: 'Spent Nov', cents: 38000 },
    { kind: 'avg-spent', label: '3-mo avg', cents: 33333 },
  ]);

  const coveredSuggestions = buildCategorySuggestions(
    { budgeted: 0, balance: -1030 },
    refs.byCategory['c-food'],
    'Nov',
    48970,
  );
  expect(coveredSuggestions.some((s) => s.kind === 'cover')).toBe(false);
});
