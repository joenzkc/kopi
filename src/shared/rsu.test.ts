import { describe, expect, test } from 'bun:test';
import { addMonthsIso, allocateUnits, computeEffectiveTrancheStatus, generateVestingSchedule, shiftVestDate } from './rsu';

describe('RSU vesting schedule generator', () => {
  test('matches front-loaded 38/32/20/10 monthly schedule with 2-month combined first vest', () => {
    const tranches = generateVestingSchedule({
      pattern: 'frontloaded_38_32_20_10',
      frequency: 'monthly',
      totalUnits: 250,
      startDate: '2026-04-05',
      firstVestDate: '2026-05-25',
      firstVestMonths: 2,
      roundWholeShares: true,
    });

    expect(tranches).toHaveLength(47);
    expect(tranches[0].vest_date).toBe('2026-05-25');
    expect(tranches[1].vest_date).toBe('2026-06-25');
    expect(tranches[tranches.length - 1].vest_date).toBe('2030-03-25');
    expect(tranches.every((t) => Number.isInteger(t.units) && t.units > 0)).toBe(true);
    expect(tranches[0].units).toBe(15);
    expect(tranches.reduce((s, t) => s + t.units, 0)).toBe(250);

    const byGrantYear = [1, 2, 3, 4].map((yr) =>
      tranches.filter((t) => t.grantYear === yr).reduce((s, t) => s + t.units, 0),
    );
    expect(byGrantYear).toEqual([95, 80, 50, 25]);
  });

  test('supports legacy frontloaded_38_32_20_10 quarterly and new monthly preset IDs', () => {
    const qtr = generateVestingSchedule({
      preset: 'frontloaded_38_32_20_10',
      totalUnits: 100,
      startDate: '2026-01-15',
    });
    expect(qtr).toHaveLength(16);
    expect(qtr.reduce((s, t) => s + t.units, 0)).toBe(100);

    const mo = generateVestingSchedule({
      preset: 'frontloaded_38_32_20_10_mo',
      totalUnits: 250,
      startDate: '2026-04-05',
      firstVestDate: '2026-05-25',
      firstVestPeriods: 2,
    });
    expect(mo).toHaveLength(47);
    expect(mo[0].units).toBe(15);
    expect(mo.reduce((s, t) => s + t.units, 0)).toBe(250);
  });

  test('supports custom yearly percentage splits with monthly or quarterly cadence', () => {
    const custom = generateVestingSchedule({
      pattern: 'custom',
      frequency: 'quarterly',
      yearlyPcts: [40, 30, 20, 10],
      totalUnits: 200,
      startDate: '2026-01-01',
      firstVestDate: '2026-04-15',
      firstVestMonths: 3,
    });
    expect(custom).toHaveLength(16);
    expect(custom[0].vest_date).toBe('2026-04-15');
    expect(custom.reduce((s, t) => s + t.units, 0)).toBe(200);
    expect(custom.slice(0, 4).reduce((s, t) => s + t.units, 0)).toBe(80);
    expect(custom.slice(4, 8).reduce((s, t) => s + t.units, 0)).toBe(60);
    expect(custom.slice(8, 12).reduce((s, t) => s + t.units, 0)).toBe(40);
    expect(custom.slice(12, 16).reduce((s, t) => s + t.units, 0)).toBe(20);
  });

  test('handles small grants without emitting zero-unit tranches and preserves exact totals across float edge cases', () => {
    const small = generateVestingSchedule({
      pattern: 'equal',
      frequency: 'monthly',
      totalUnits: 10,
      startDate: '2026-01-01',
      firstVestDate: '2026-02-01',
      firstVestMonths: 1,
      roundWholeShares: true,
    });
    expect(small.every((t) => t.units > 0)).toBe(true);
    expect(small.reduce((s, t) => s + t.units, 0)).toBe(10);

    // IEEE-754 edge case: 3 shares across 7 equal weights
    const seven = allocateUnits(3, Array(7).fill(1 / 7), true);
    expect(seven.reduce((a, b) => a + b, 0)).toBe(3);

    // Fractional grant total falls back to 4-decimal exact total
    const frac = allocateUnits(12.5, [25, 25, 25, 25], true);
    expect(frac.reduce((a, b) => a + b, 0)).toBe(12.5);
  });

  test('anchors 31st-of-month vest dates cleanly without drifting after February', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28');
    const tranches = generateVestingSchedule({
      pattern: 'equal',
      frequency: 'monthly',
      years: 1,
      totalUnits: 12,
      startDate: '2026-01-01',
      firstVestDate: '2026-01-31',
      firstVestMonths: 1,
    });
    expect(tranches.slice(0, 4).map((t) => t.vest_date)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });

  test('standard back-loaded 5/15/40/40 preserves 6-vest schedule', () => {
    const backloaded = generateVestingSchedule({
      pattern: 'backloaded_5_15_40_40',
      frequency: 'semiannual',
      totalUnits: 100,
      startDate: '2026-01-15',
      firstVestDate: '2027-01-15',
      firstVestMonths: 12,
    });
    expect(backloaded.map((t) => [t.vest_date, t.units])).toEqual([
      ['2027-01-15', 5],
      ['2028-01-15', 15],
      ['2028-07-15', 20],
      ['2029-01-15', 20],
      ['2029-07-15', 20],
      ['2030-01-15', 20],
    ]);
  });

  test('shiftVestDate shifts a grant from one day-of-month to another starting at a chosen vest', () => {
    // Cross-month day shift (e.g. 25th -> 1st of next month starting Feb 2027)
    const dates = ['2026-12-25', '2027-01-25', '2027-02-25', '2027-03-25', '2027-04-25'];
    expect(dates.map((d) => shiftVestDate(d, '2027-02-25', '2027-03-01'))).toEqual([
      '2026-12-25',
      '2027-01-25',
      '2027-03-01',
      '2027-04-01',
      '2027-05-01',
    ]);

    // Same-month day-of-month change with month-end clamping (15th -> 31st)
    const qDates = ['2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15'];
    expect(qDates.map((d) => shiftVestDate(d, '2027-01-15', '2027-01-31'))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);

    // Multi-month pause push-out (+3 months)
    expect(shiftVestDate('2027-06-15', '2027-04-15', '2027-07-15')).toBe('2027-09-15');
  });

  test('computeEffectiveTrancheStatus keeps transferred, sold and forfeited fixed and auto-vests scheduled tranches', () => {
    expect(computeEffectiveTrancheStatus('transferred', '2099-01-01', '2026-01-01')).toBe('transferred');
    expect(computeEffectiveTrancheStatus('transferred', '2020-01-01', '2026-01-01')).toBe('transferred');
    expect(computeEffectiveTrancheStatus('sold', '2020-01-01', '2026-01-01')).toBe('sold');
    expect(computeEffectiveTrancheStatus('forfeited', '2020-01-01', '2026-01-01')).toBe('forfeited');
    expect(computeEffectiveTrancheStatus('scheduled', '2026-01-01', '2026-01-01')).toBe('vested');
    expect(computeEffectiveTrancheStatus('scheduled', '2026-01-02', '2026-01-01')).toBe('unvested');
  });
});

