import type { ActualSchedule, RecurConfig } from '../../shared/types';

interface CalendarDate {
  y: number;
  m: number;
  d: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function parseISODate(value: string): CalendarDate | null {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

function formatISODate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function toEpochDay(date: CalendarDate): number {
  return Math.floor(Date.UTC(date.y, date.m - 1, date.d) / 86_400_000);
}

function addDays(date: CalendarDate, delta: number): string {
  const dt = new Date(Date.UTC(date.y, date.m - 1, date.d + delta));
  return formatISODate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function applyWeekendSkip(iso: string, mode: 'before' | 'after'): string {
  const parsed = parseISODate(iso);
  if (!parsed) return iso;
  const dow = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d)).getUTCDay();
  if (dow === 6) return addDays(parsed, mode === 'after' ? 2 : -1);
  if (dow === 0) return addDays(parsed, mode === 'after' ? 1 : -2);
  return iso;
}

function stepFromStart(
  start: CalendarDate,
  frequency: RecurConfig['frequency'],
  interval: number,
  step: number,
): { iso: string; clamped: boolean } {
  switch (frequency) {
    case 'daily':
      return { iso: addDays(start, step * interval), clamped: false };
    case 'weekly':
      return { iso: addDays(start, step * 7 * interval), clamped: false };
    case 'monthly': {
      const totalMonths = start.y * 12 + (start.m - 1) + step * interval;
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      const d = Math.min(start.d, daysInMonth(y, m));
      return { iso: formatISODate(y, m, d), clamped: d < start.d };
    }
    case 'yearly': {
      const y = start.y + step * interval;
      const d = Math.min(start.d, daysInMonth(y, start.m));
      return { iso: formatISODate(y, start.m, d), clamped: d < start.d };
    }
  }
}

function estimateInitialStep(
  start: CalendarDate,
  ref: CalendarDate,
  frequency: RecurConfig['frequency'],
  interval: number,
): number {
  let approx = 0;
  switch (frequency) {
    case 'daily':
      approx = Math.floor((toEpochDay(ref) - toEpochDay(start)) / interval);
      break;
    case 'weekly':
      approx = Math.floor((toEpochDay(ref) - toEpochDay(start)) / (7 * interval));
      break;
    case 'monthly': {
      const diffMonths = (ref.y - start.y) * 12 + (ref.m - start.m);
      approx = Math.floor(diffMonths / interval);
      break;
    }
    case 'yearly':
      approx = Math.floor((ref.y - start.y) / interval);
      break;
  }
  return Math.max(0, approx - 2);
}

export interface AdvancedScheduleDate {
  /** Updated `date` value to write back to Actual via `updateSchedule(..., true)`. */
  nextDateConfig: string | RecurConfig;
  /** Next effective due date after advancing, or `null` when the early post completes the bill. */
  advancedTo: string | null;
}

/**
 * Advances a future bill's schedule config after an early post on `today`, matching Actual's
 * "Post transaction today" behavior so the early-paid occurrence is not posted again on `occurrenceDate`.
 * Returns `null` when the schedule uses custom recurrence rules or anchor clamping that cannot be
 * represented safely via `date.start` alone (in which case Kopi falls back to occurrence-ID tracking).
 */
export function advanceScheduleDate(
  date: ActualSchedule['date'],
  occurrenceDate: string,
  today: string,
): AdvancedScheduleDate | null {
  if (!date || !parseISODate(today) || !parseISODate(occurrenceDate)) return null;
  if (typeof date === 'string') {
    return { nextDateConfig: today, advancedTo: null };
  }
  if (date.patterns && date.patterns.length > 0) return null;

  const start = parseISODate(date.start);
  const ref = parseISODate(occurrenceDate > today ? occurrenceDate : today);
  if (!start || !ref) return null;

  const interval = Math.max(1, Math.floor(date.interval || 1));
  const weekendMode = date.weekendSolveMode === 'after' ? 'after' : 'before';
  const startStep = estimateInitialStep(start, ref, date.frequency, interval);

  for (let step = startStep; step < startStep + 120; step += 1) {
    if (date.endMode === 'after_n_occurrences') {
      if (typeof date.endOccurrences !== 'number' || step >= date.endOccurrences) {
        return { nextDateConfig: today, advancedTo: null };
      }
    }

    const { iso: unshifted, clamped } = stepFromStart(start, date.frequency, interval, step);
    if (date.endMode === 'on_date' && date.endDate && unshifted > date.endDate) {
      return { nextDateConfig: today, advancedTo: null };
    }

    const effective = date.skipWeekend ? applyWeekendSkip(unshifted, weekendMode) : unshifted;
    if (effective > occurrenceDate && effective > today) {
      // Avoid shifting a monthly 29th–31st or leap-day anchor onto a shorter month's last day.
      if (clamped) return null;

      const nextConfig: RecurConfig = { ...date, start: unshifted };
      if (date.endMode === 'after_n_occurrences' && typeof date.endOccurrences === 'number') {
        nextConfig.endOccurrences = date.endOccurrences - step;
      }
      return { nextDateConfig: nextConfig, advancedTo: effective };
    }
  }

  return null;
}
