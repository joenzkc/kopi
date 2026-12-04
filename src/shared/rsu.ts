import type { RsuEffectiveStatus, RsuTrancheStatus } from './types';

export type VestingPreset =
  | 'standard_4yr_cliff_qtr'
  | 'equal_4yr_qtr'
  | 'standard_4yr_cliff_mo'
  | 'equal_4yr_annual'
  | 'backloaded_5_15_40_40'
  | 'frontloaded_38_32_20_10'
  | 'frontloaded_38_32_20_10_mo'
  | 'custom';

export type VestingPattern =
  | 'equal'
  | 'frontloaded_38_32_20_10'
  | 'backloaded_5_15_40_40'
  | 'custom';

export type VestingFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual';

export interface VestingScheduleOptions {
  preset?: VestingPreset;
  /** Composable pattern (preferred by the redesigned schedule builder). */
  pattern?: VestingPattern;
  totalUnits: number;
  /** Vesting start date (YYYY-MM-DD). Used when `firstVestDate` is omitted. */
  startDate: string;
  /** Exact date of the first vesting event (YYYY-MM-DD, e.g. 2026-05-15). Subsequent vests step from this anchor. */
  firstVestDate?: string;
  /** Months covered by the first vest (e.g. 2 for a 2-month catch-up, 12 for a 1-year cliff). Overrides `cliffMonths` when set. */
  firstVestMonths?: number;
  /** Alternative to `firstVestMonths`: number of base periods merged into the first vest. */
  firstVestPeriods?: number;
  years?: number;
  cliffMonths?: number;
  frequency?: VestingFrequency;
  /** Custom per-year percentage weights (e.g. [38, 32, 20, 10]). */
  yearlyPcts?: number[];
  roundWholeShares?: boolean;
}

export interface GeneratedTranche {
  vest_date: string;
  units: number;
  status: RsuTrancheStatus;
  /** 1-based grant year index (1..years) for quick year-by-year preview grouping. */
  grantYear?: number;
}

export const VESTING_PATTERNS: Array<{
  id: VestingPattern;
  label: string;
  description: string;
  defaultFrequency: VestingFrequency;
  defaultFirstVestMonths: number;
}> = [
  {
    id: 'equal',
    label: 'Equal (25 / 25 / 25 / 25)',
    description: 'Even split across 4 years',
    defaultFrequency: 'quarterly',
    defaultFirstVestMonths: 12,
  },
  {
    id: 'frontloaded_38_32_20_10',
    label: 'Front-loaded (38 / 32 / 20 / 10)',
    description: 'Heavier in Years 1–2, lighter in Years 3–4',
    defaultFrequency: 'monthly',
    defaultFirstVestMonths: 1,
  },
  {
    id: 'backloaded_5_15_40_40',
    label: 'Back-loaded (5 / 15 / 40 / 40)',
    description: 'Lighter in Years 1–2, heavier in Years 3–4',
    defaultFrequency: 'semiannual',
    defaultFirstVestMonths: 12,
  },
  {
    id: 'custom',
    label: 'Custom split',
    description: 'Choose duration and yearly percentages',
    defaultFrequency: 'quarterly',
    defaultFirstVestMonths: 12,
  },
];

export const VESTING_PRESETS: Array<{ id: VestingPreset; label: string; description: string }> = [
  { id: 'standard_4yr_cliff_qtr', label: '4yr · 1yr cliff · Qtr', description: '25% after 1 year, then 6.25% quarterly' },
  { id: 'equal_4yr_qtr', label: '4yr · Quarterly', description: '6.25% every quarter for 4 years (no cliff)' },
  { id: 'standard_4yr_cliff_mo', label: '4yr · 1yr cliff · Mo', description: '25% after 1 year, then monthly for 3 years' },
  { id: 'equal_4yr_annual', label: '4yr · Annual', description: '25% every year for 4 years' },
  { id: 'backloaded_5_15_40_40', label: '5 / 15 / 40 / 40', description: '5% Yr 1, 15% Yr 2, 20% every 6mo in Yr 3–4' },
  { id: 'frontloaded_38_32_20_10', label: '38 / 32 / 20 / 10 · Qtr', description: 'Front-loaded quarterly over 4 years' },
  { id: 'frontloaded_38_32_20_10_mo', label: '38 / 32 / 20 / 10 · Mo', description: 'Front-loaded monthly over 4 years' },
  { id: 'custom', label: 'Custom', description: 'Choose duration, cliff, and frequency' },
];

export function firstVestOptionsFor(frequency: VestingFrequency): Array<{ value: number; label: string }> {
  switch (frequency) {
    case 'monthly':
      return [
        { value: 1, label: '1 mo (regular)' },
        { value: 2, label: '2 mo (catch-up)' },
        { value: 3, label: '3 mo' },
        { value: 6, label: '6 mo' },
        { value: 12, label: '12 mo (1yr cliff)' },
      ];
    case 'quarterly':
      return [
        { value: 3, label: '3 mo (regular)' },
        { value: 6, label: '6 mo' },
        { value: 12, label: '12 mo (1yr cliff)' },
      ];
    case 'semiannual':
      return [
        { value: 6, label: '6 mo (regular)' },
        { value: 12, label: '12 mo (1yr cliff)' },
      ];
    case 'annual':
      return [{ value: 12, label: '12 mo (regular)' }];
  }
}

/** Adds `months` calendar months to a YYYY-MM-DD string, clamping day to month end (e.g. Jan 31 + 1m -> Feb 28). */
export function addMonthsIso(isoDate: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);

  const totalMonths = year * 12 + monthIdx + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Shifts `isoDate` when `isoDate >= fromIso`, applying the calendar-month offset from `fromIso` to `toIso`
 * and anchoring the day-of-month to `toIso`'s day (clamping month-ends cleanly).
 * Example: shifting from 2027-02-25 -> 2027-03-01 moves 2027-03-25 -> 2027-04-01, 2027-04-25 -> 2027-05-01, etc.
 */
export function shiftVestDate(isoDate: string, fromIso: string, toIso: string): string {
  const isoRe = /^(\d{4})-(\d{2})-(\d{2})$/;
  const cur = isoRe.exec(isoDate);
  const from = isoRe.exec(fromIso);
  const to = isoRe.exec(toIso);
  if (!cur || !from || !to) return isoDate;
  if (isoDate < fromIso) return isoDate;

  const monthDelta = (Number(to[1]) * 12 + Number(to[2])) - (Number(from[1]) * 12 + Number(from[2]));
  const targetDay = Number(to[3]);

  const totalMonths = Number(cur[1]) * 12 + (Number(cur[2]) - 1) + monthDelta;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(targetDay, daysInTargetMonth);

  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/** Calendar day difference (toIso - fromIso). Positive means `toIso` is in the future. */
export function daysBetweenIso(fromIso: string, toIso: string): number {
  const parse = (s: string) => {
    const [y, mo, d] = s.split('-').map(Number);
    return Date.UTC(y, (mo || 1) - 1, d || 1);
  };
  return Math.round((parse(toIso) - parse(fromIso)) / 86_400_000);
}

/** Effective status: 'scheduled' tranches on or before today auto-vest. */
export function computeEffectiveTrancheStatus(
  status: RsuTrancheStatus,
  vestDate: string,
  todayIso: string,
): RsuEffectiveStatus {
  if (status === 'sold') return 'sold';
  if (status === 'transferred') return 'transferred';
  if (status === 'forfeited') return 'forfeited';
  if (status === 'vested') return 'vested';
  return vestDate <= todayIso ? 'vested' : 'unvested';
}

const EPS = 1e-9;

/**
 * Allocates `totalUnits` across `weights` so the sum matches `totalUnits` cleanly.
 * Uses cumulative floor rounding for whole shares (matching standard brokerage RSU schedules).
 */
export function allocateUnits(totalUnits: number, weights: number[], roundWholeShares: boolean): number[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0 || weights.length === 0) return [];

  if (roundWholeShares && Number.isInteger(totalUnits)) {
    let cumWeight = 0;
    let prevFloor = 0;
    return weights.map((w, idx) => {
      cumWeight += w;
      const curFloor =
        idx === weights.length - 1
          ? totalUnits
          : Math.min(totalUnits, Math.floor((totalUnits * cumWeight) / sumW + EPS));
      const delta = Math.max(0, curFloor - prevFloor);
      prevFloor = curFloor;
      return delta;
    });
  }

  // Fractional allocation rounded to 4 decimals, placing rounding dust on the last tranche
  const exact = weights.map((w) => (totalUnits * w) / sumW);
  const rounded = exact.map((v) => Math.round(v * 10_000) / 10_000);
  const sumRounded = rounded.reduce((a, b) => a + b, 0);
  const diff = Math.round((totalUnits - sumRounded) * 10_000) / 10_000;
  if (rounded.length > 0 && diff !== 0) {
    rounded[rounded.length - 1] = Math.max(0, Math.round((rounded[rounded.length - 1] + diff) * 10_000) / 10_000);
  }
  return rounded;
}

export function frequencyStepMonths(freq: VestingFrequency): number {
  switch (freq) {
    case 'monthly':
      return 1;
    case 'quarterly':
      return 3;
    case 'semiannual':
      return 6;
    case 'annual':
      return 12;
  }
}

interface ScheduleEntry {
  monthOffset: number;
  weight: number;
  grantYear: number;
}

function buildYearlyEntries(
  yearWeights: number[],
  frequency: VestingFrequency,
  firstVestMonths: number,
): ScheduleEntry[] {
  const step = frequencyStepMonths(frequency);
  const periodsPerYear = 12 / step;
  const base: ScheduleEntry[] = [];

  yearWeights.forEach((yw, yrIdx) => {
    const w = Math.max(0, yw);
    for (let p = 1; p <= periodsPerYear; p++) {
      base.push({
        monthOffset: yrIdx * 12 + p * step,
        weight: w / periodsPerYear,
        grantYear: yrIdx + 1,
      });
    }
  });

  if (base.length === 0) return [];
  const totalMonths = yearWeights.length * 12;
  const clampedFirst = Math.min(totalMonths, Math.max(step, Math.round(firstVestMonths)));
  const mergedCount = Math.min(base.length, Math.max(1, Math.round(clampedFirst / step)));

  const firstWeight = base.slice(0, mergedCount).reduce((sum, e) => sum + e.weight, 0);
  const firstEntry: ScheduleEntry = {
    monthOffset: base[mergedCount - 1].monthOffset,
    weight: firstWeight,
    grantYear: 1,
  };
  return [firstEntry, ...base.slice(mergedCount)];
}

function resolvePatternEntries(opts: VestingScheduleOptions): ScheduleEntry[] {
  const firstMonthsFor = (freq: VestingFrequency): number | undefined => {
    if (opts.firstVestMonths !== undefined) return opts.firstVestMonths;
    if (opts.firstVestPeriods !== undefined) return opts.firstVestPeriods * frequencyStepMonths(freq);
    if (opts.cliffMonths && opts.cliffMonths > 0) return opts.cliffMonths;
    return undefined;
  };

  if (opts.pattern) {
    const freq = opts.frequency ?? VESTING_PATTERNS.find((p) => p.id === opts.pattern)?.defaultFrequency ?? 'quarterly';
    const fStep = frequencyStepMonths(freq);
    const defaultFirst = VESTING_PATTERNS.find((p) => p.id === opts.pattern)?.defaultFirstVestMonths ?? fStep;
    const firstMo = firstMonthsFor(freq) ?? defaultFirst;

    if (opts.pattern === 'equal') {
      const years = Math.min(6, Math.max(1, Math.round(opts.years ?? 4)));
      return buildYearlyEntries(Array(years).fill(100 / years), freq, firstMo);
    }
    if (opts.pattern === 'frontloaded_38_32_20_10') {
      return buildYearlyEntries([38, 32, 20, 10], freq, firstMo);
    }
    if (opts.pattern === 'backloaded_5_15_40_40') {
      if (freq === 'semiannual' && firstMo === 12) {
        return [
          { monthOffset: 12, weight: 5, grantYear: 1 },
          { monthOffset: 24, weight: 15, grantYear: 2 },
          { monthOffset: 30, weight: 20, grantYear: 3 },
          { monthOffset: 36, weight: 20, grantYear: 3 },
          { monthOffset: 42, weight: 20, grantYear: 4 },
          { monthOffset: 48, weight: 20, grantYear: 4 },
        ];
      }
      return buildYearlyEntries([5, 15, 40, 40], freq, firstMo);
    }
    // custom pattern
    const years = Math.min(6, Math.max(1, Math.round(opts.years ?? (opts.yearlyPcts?.length || 4))));
    const validPcts = opts.yearlyPcts && opts.yearlyPcts.length > 0 && opts.yearlyPcts.some((n) => n > 0)
      ? opts.yearlyPcts.slice(0, 6)
      : Array(years).fill(100 / years);
    return buildYearlyEntries(validPcts, freq, firstMo);
  }

  const preset = opts.preset ?? 'standard_4yr_cliff_qtr';
  if (preset === 'standard_4yr_cliff_qtr') {
    return buildYearlyEntries([25, 25, 25, 25], 'quarterly', 12);
  }
  if (preset === 'equal_4yr_qtr') {
    return buildYearlyEntries([25, 25, 25, 25], 'quarterly', 3);
  }
  if (preset === 'standard_4yr_cliff_mo') {
    return buildYearlyEntries([25, 25, 25, 25], 'monthly', 12);
  }
  if (preset === 'equal_4yr_annual') {
    return buildYearlyEntries([25, 25, 25, 25], 'annual', 12);
  }
  if (preset === 'backloaded_5_15_40_40') {
    return [
      { monthOffset: 12, weight: 5, grantYear: 1 },
      { monthOffset: 24, weight: 15, grantYear: 2 },
      { monthOffset: 30, weight: 20, grantYear: 3 },
      { monthOffset: 36, weight: 20, grantYear: 3 },
      { monthOffset: 42, weight: 20, grantYear: 4 },
      { monthOffset: 48, weight: 20, grantYear: 4 },
    ];
  }
  if (preset === 'frontloaded_38_32_20_10_mo') {
    const firstMo = firstMonthsFor('monthly') ?? 1;
    return buildYearlyEntries([38, 32, 20, 10], 'monthly', firstMo);
  }
  if (preset === 'frontloaded_38_32_20_10') {
    const freq = opts.frequency ?? 'quarterly';
    const firstMo = firstMonthsFor(freq) ?? frequencyStepMonths(freq);
    return buildYearlyEntries([38, 32, 20, 10], freq, firstMo);
  }

  // custom preset
  const freq = opts.frequency ?? 'quarterly';
  const years = Math.min(6, Math.max(1, Math.round(opts.years ?? (opts.yearlyPcts?.length || 4))));
  const validPcts = opts.yearlyPcts && opts.yearlyPcts.length > 0 && opts.yearlyPcts.some((n) => n > 0)
    ? opts.yearlyPcts.slice(0, 6)
    : Array(years).fill(100 / years);
  const firstMo = firstMonthsFor(freq) ?? frequencyStepMonths(freq);
  return buildYearlyEntries(validPcts, freq, firstMo);
}

export function generateVestingSchedule(opts: VestingScheduleOptions): GeneratedTranche[] {
  const { totalUnits, startDate, firstVestDate } = opts;
  const hasFirstVest = Boolean(firstVestDate && /^\d{4}-\d{2}-\d{2}$/.test(firstVestDate));
  const hasStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  if (!Number.isFinite(totalUnits) || totalUnits <= 0 || (!hasFirstVest && !hasStart)) {
    return [];
  }

  const entries = resolvePatternEntries(opts);
  if (entries.length === 0) return [];

  const roundWhole = opts.roundWholeShares ?? Number.isInteger(totalUnits);
  const units = allocateUnits(
    totalUnits,
    entries.map((e) => e.weight),
    roundWhole,
  );
  const firstOffset = entries[0].monthOffset;

  return entries
    .map((e, i) => ({
      vest_date: hasFirstVest
        ? addMonthsIso(firstVestDate!, e.monthOffset - firstOffset)
        : addMonthsIso(startDate, e.monthOffset),
      units: units[i] ?? 0,
      status: 'scheduled' as RsuTrancheStatus,
      grantYear: e.grantYear,
    }))
    .filter((t) => t.units > 0);
}
