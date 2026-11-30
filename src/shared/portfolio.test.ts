import { expect, test } from 'bun:test';
import { combinePurchase, sameInstrument } from './portfolio';

test('purchase average weights units and includes fees without rounding fractional holdings', () => {
  const next = combinePurchase(10, 100, 5, 130, 10);
  expect(next.quantity).toBe(15);
  expect(next.averageCost).toBeCloseTo(1660 / 15, 10);
  expect(next.purchaseCost).toBe(660);
  expect(combinePurchase(0.125, 40000, 0.025, 50000, 2).averageCost).toBeCloseTo(6252 / 0.15, 8);
  expect(combinePurchase(0, 0, 2, 10, 1).averageCost).toBe(10.5);
});

test('invalid or overflowing inputs cannot produce a saved average', () => {
  for (const args of [[1, 1, 0, 1, 0], [1, 1, 1, -1, 0], [1, 1, 1, 1, -1], [1e308, 1e308, 1, 1, 0], [NaN, 1, 1, 1, 0]]) expect(() => combinePurchase(...args as [number, number, number, number, number])).toThrow();
});

test('instrument identity distinguishes providers while treating stock and ETF as one quote family', () => {
  expect(sameInstrument({ asset_type: 'stock', provider_id: 'vwra.l' }, { asset_type: 'etf', provider_id: 'VWRA.L' })).toBe(true);
  expect(sameInstrument({ asset_type: 'crypto', provider_id: 'bitcoin' }, { asset_type: 'stock', provider_id: 'bitcoin' })).toBe(false);
});
