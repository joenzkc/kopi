import { describe, expect, test } from 'bun:test';
import type { ActualPayee } from '@shared/types';
import { filterPayees, hasExactPayee, normalizePayeeName, uniquePayees } from './payees';

describe('payees helper', () => {
  test('uniquePayees deduplicates by trimmed case-insensitive name and prefers categorized records', () => {
    const payees: ActualPayee[] = [
      { id: '1', name: 'Utility Co' },
      { id: '2', name: '  utility co  ', defaultCategoryId: 'cat-bills', category: 'cat-bills' },
      { id: '3', name: 'Utility Co' },
      { id: '4', name: 'Transfer Account', transfer_acct: 'acct-2' },
      { id: '5', name: '   ' },
      { id: '6', name: 'Corner Cafe' },
    ];

    const result = uniquePayees(payees);
    expect(result.map((p) => p.id)).toEqual(['2', '6']);
    expect(result[0].name).toBe('utility co');
  });

  test('filterPayees ranks exact, prefix, word-boundary, then mid-word matches without duplicates', () => {
    const payees: ActualPayee[] = [
      { id: '1', name: 'Supermarket' },
      { id: '2', name: 'Blue Park' },
      { id: '3', name: 'Parkway Diner' },
      { id: '4', name: 'Park' },
      { id: '5', name: 'Park' },
      { id: '6', name: 'Spark Cafe' },
    ];

    const result = filterPayees(payees, 'park');
    expect(result.map((p) => p.name)).toEqual(['Park', 'Parkway Diner', 'Blue Park', 'Spark Cafe']);
  });

  test('filterPayees respects limit and empty query returns sorted unique payees', () => {
    const payees: ActualPayee[] = [
      { id: '1', name: 'Harbor Bakery' },
      { id: '2', name: 'Corner Cafe' },
      { id: '3', name: 'Corner Cafe' },
      { id: '4', name: 'Green Grocer' },
    ];

    expect(filterPayees(payees, '').map((p) => p.name)).toEqual(['Corner Cafe', 'Green Grocer', 'Harbor Bakery']);
    expect(filterPayees(payees, '', 2).map((p) => p.name)).toEqual(['Corner Cafe', 'Green Grocer']);
  });

  test('hasExactPayee ignores transfer payees and trims whitespace', () => {
    const payees: ActualPayee[] = [
      { id: '1', name: 'Corner Cafe' },
      { id: '2', name: 'Savings', transfer_acct: 'acct-sav' },
    ];

    expect(hasExactPayee(payees, '  corner cafe ')).toBe(true);
    expect(hasExactPayee(payees, 'Savings')).toBe(false);
    expect(hasExactPayee(payees, '   ')).toBe(false);
    expect(normalizePayeeName('  Corner Cafe ')).toBe('corner cafe');
  });
});
