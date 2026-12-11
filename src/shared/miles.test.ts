import { describe, expect, test } from 'bun:test';
import {
  daysUntilExpiry,
  enrichMilesPool,
  formatRatioLabel,
  fromEquivalentMiles,
  getExpiryUrgency,
  getMilesPreset,
  MILES_PRESETS,
  summarizeMiles,
  toEquivalentMiles,
} from './miles';
import type { MilesPoolRecord } from './types';

function makePool(overrides: Partial<MilesPoolRecord> = {}): MilesPoolRecord {
  return {
    id: 'p1',
    name: 'Pool',
    preset: 'custom',
    kind: 'bank_points',
    unit_label: 'pts',
    ratio_points: 1,
    ratio_miles: 2,
    transfer_block_points: 5000,
    transfer_fee_sgd: 27.25,
    cards_note: '',
    expiry_rule: '',
    next_expiry_date: null,
    next_expiry_points: null,
    balance: 0,
    sort_order: 0,
    last_checked_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('miles math and presets', () => {
  test('includes KrisFlyer, Citi Rewards, DBS Points, and UOB UNI$ presets', () => {
    expect(MILES_PRESETS.map((p) => p.id)).toEqual(['krisflyer', 'citi_rewards', 'dbs_points', 'uob_unidollar']);
    expect(getMilesPreset('citi_rewards')?.ratioPoints).toBe(2.5);
    expect(getMilesPreset('citi_rewards')?.ratioMiles).toBe(1);
    expect(getMilesPreset('dbs_points')?.ratioMiles).toBe(2);
    expect(getMilesPreset('uob_unidollar')?.unitLabel).toBe('UNI$');
  });

  test('converts points to equivalent miles accurately across fractional ratios', () => {
    // Citi Rewards: 2.5 pts = 1 mile
    expect(toEquivalentMiles(25000, 2.5, 1)).toBe(10000);
    expect(toEquivalentMiles(31250, 2.5, 1)).toBe(12500);
    expect(toEquivalentMiles(24999, 2.5, 1)).toBe(9999);
    // DBS & UOB: 1 pt = 2 miles
    expect(toEquivalentMiles(5000, 1, 2)).toBe(10000);
    expect(toEquivalentMiles(8400, 1, 2)).toBe(16800);
    // KrisFlyer: 1:1
    expect(toEquivalentMiles(42500, 1, 1)).toBe(42500);
    // Round-trip helper
    expect(fromEquivalentMiles(10000, 2.5, 1)).toBe(25000);
    expect(fromEquivalentMiles(10000, 1, 2)).toBe(5000);
  });

  test('computes full transfer blocks, orphan points, and points to next block', () => {
    const citi = enrichMilesPool(
      makePool({
        name: 'Citi Rewards',
        ratio_points: 2.5,
        ratio_miles: 1,
        transfer_block_points: 25000,
        balance: 31250,
      }),
    );
    expect(citi.equivalentMiles).toBe(12500);
    expect(citi.fullBlocks).toBe(1);
    expect(citi.blockMiles).toBe(10000);
    expect(citi.usableMiles).toBe(10000);
    expect(citi.orphanPoints).toBe(6250);
    expect(citi.pointsToNextBlock).toBe(18750);
    expect(citi.ratioLabel).toBe('2.5 pts = 1 mi');

    const uobUnderBlock = enrichMilesPool(
      makePool({
        name: 'UOB UNI$',
        unit_label: 'UNI$',
        ratio_points: 1,
        ratio_miles: 2,
        transfer_block_points: 5000,
        balance: 4100,
      }),
    );
    expect(uobUnderBlock.equivalentMiles).toBe(8200);
    expect(uobUnderBlock.fullBlocks).toBe(0);
    expect(uobUnderBlock.usableMiles).toBe(0);
    expect(uobUnderBlock.pointsToNextBlock).toBe(900);
    expect(uobUnderBlock.ratioLabel).toBe('1 UNI$ = 2 mi');

    const exactBlock = enrichMilesPool(makePool({ balance: 10000, transfer_block_points: 5000 }));
    expect(exactBlock.fullBlocks).toBe(2);
    expect(exactBlock.orphanPoints).toBe(0);
    expect(exactBlock.pointsToNextBlock).toBe(5000);
  });

  test('summarizes total equivalent vs usable-now miles across airline and bank pools', () => {
    const kf = enrichMilesPool(
      makePool({ id: 'kf', kind: 'airline', unit_label: 'miles', ratio_points: 1, ratio_miles: 1, transfer_block_points: 0, balance: 42500 }),
    );
    const citi = enrichMilesPool(
      makePool({ id: 'citi', ratio_points: 2.5, ratio_miles: 1, transfer_block_points: 25000, balance: 31250 }),
    );
    const dbs = enrichMilesPool(
      makePool({ id: 'dbs', ratio_points: 1, ratio_miles: 2, transfer_block_points: 5000, balance: 8400 }),
    );
    const uob = enrichMilesPool(
      makePool({ id: 'uob', unit_label: 'UNI$', ratio_points: 1, ratio_miles: 2, transfer_block_points: 5000, balance: 4100 }),
    );

    const summary = summarizeMiles([kf, citi, dbs, uob]);
    expect(summary.airlineMiles).toBe(42500);
    expect(summary.bankEquivalentMiles).toBe(12500 + 16800 + 8200);
    expect(summary.totalEquivalentMiles).toBe(80000);
    // Usable blocks: KF 42,500 + Citi 10,000 + DBS 10,000 + UOB 0 = 62,500
    expect(summary.bankConvertibleMiles).toBe(20000);
    expect(summary.usableMilesNow).toBe(62500);
    expect(summary.poolCount).toBe(4);
    expect(summary.expiringSoonCount).toBe(0);
    expect(formatRatioLabel(kf)).toBe('1:1 miles');
  });

  test('computes expiry rules, days until expiry, urgency, and expiringSoonCount', () => {
    for (const preset of MILES_PRESETS) {
      expect(preset.expiryRule.length).toBeGreaterThan(0);
    }
    expect(daysUntilExpiry('2026-07-01', '2026-06-01')).toBe(30);
    expect(daysUntilExpiry('2026-05-31', '2026-06-01')).toBe(-1);
    expect(getExpiryUrgency(-1)).toBe('expired');
    expect(getExpiryUrgency(45)).toBe('soon');
    expect(getExpiryUrgency(91)).toBe('upcoming');
    expect(getExpiryUrgency(null)).toBeNull();

    const soonPool = enrichMilesPool(
      makePool({ id: 'soon', preset: 'krisflyer', kind: 'airline', next_expiry_date: '2026-07-15', next_expiry_points: 8000 }),
      '2026-06-01',
    );
    expect(soonPool.expiry_rule).toBe('3 years from end of month earned');
    expect(soonPool.expiryUrgency).toBe('soon');
    expect(soonPool.daysUntilExpiry).toBe(44);

    const farPool = enrichMilesPool(
      makePool({ id: 'far', preset: 'uob_unidollar', next_expiry_date: '2027-06-30', next_expiry_points: 2000 }),
      '2026-06-01',
    );
    expect(farPool.expiry_rule).toBe('2 years from end of quarter earned');
    expect(farPool.expiryUrgency).toBe('upcoming');

    expect(summarizeMiles([soonPool, farPool]).expiringSoonCount).toBe(1);
  });
});
