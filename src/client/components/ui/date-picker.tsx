import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Popover } from '@base-ui/react/popover';
import { Button } from '@client/components/ui/button';
import { cn } from '@client/lib/utils';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function parseIsoDate(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number): string {
  const d = new Date(year, month - 1, day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayIso(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function addDaysIso(iso: string, delta: number): string {
  const p = parseIsoDate(iso);
  if (!p) return todayIso();
  return toIsoDate(p.year, p.month, p.day + delta);
}

function formatFieldDate(iso: string): string {
  const p = parseIsoDate(iso);
  if (!p) return 'Pick a date';
  return new Date(p.year, p.month - 1, p.day).toLocaleDateString('en-SG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatMonthTitle(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleDateString('en-SG', {
    month: 'long',
    year: 'numeric',
  });
}

interface CalendarCell {
  iso: string;
  day: number;
  inMonth: boolean;
  disabled: boolean;
}

function buildMonthGrid(year: number, month: number, min?: string, max?: string): CalendarCell[] {
  const firstDow = new Date(year, month - 1, 1).getDay();
  // Always render 6 weeks (42 cells) so popup height never jumps when paging between 5- and 6-week months.
  const totalCells = 42;
  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - firstDow + 1;
    const d = new Date(year, month - 1, dayOffset);
    const iso = toIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
    const inMonth = d.getFullYear() === year && d.getMonth() + 1 === month;
    const disabled = Boolean((min && iso < min) || (max && iso > max));
    cells.push({ iso, day: d.getDate(), inMonth, disabled });
  }
  return cells;
}

export interface DatePickerProps {
  value: string;
  onValueChange: (iso: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  /** `field`: full-width form input; `chip`: compact pill (e.g. TransactionFlow "Other"). */
  variant?: 'field' | 'chip';
  /** Custom label for `chip` variant (e.g. "Other" or "Fri, 27 Nov"). */
  chipLabel?: string;
  /** Active highlight state for `chip` variant. */
  chipActive?: boolean;
  align?: 'start' | 'center' | 'end';
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Kopi-styled calendar date picker built on Base UI Popover.
 * Replaces native OS `<input type="date">` popups with Midnight/Lime tokens,
 * quick month/year jump, and arrow-key navigation.
 */
export function DatePicker({
  value,
  onValueChange,
  min,
  max,
  disabled,
  id,
  name,
  placeholder = 'Pick a date',
  variant = 'field',
  chipLabel,
  chipActive = false,
  align = 'end',
  className,
  style,
  ...rest
}: DatePickerProps) {
  const today = todayIso();
  const todayParsed = parseIsoDate(today)!;
  const parsedValue = parseIsoDate(value);
  const parsed = parsedValue ?? todayParsed;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'days' | 'months'>('days');
  const [viewYear, setViewYear] = useState(parsed.year);
  const [viewMonth, setViewMonth] = useState(parsed.month);
  const [focusedIso, setFocusedIso] = useState(value || today);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setMode('days');
      return;
    }
    const p = parseIsoDate(value) ?? parseIsoDate(today)!;
    setViewYear(p.year);
    setViewMonth(p.month);
    setFocusedIso(value || today);
    setMode('days');
  }, [open, today, value]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth, min, max), [viewYear, viewMonth, min, max]);

  const canGoPrevMonth = useMemo(() => {
    if (!min) return true;
    return toIsoDate(viewYear, viewMonth, 0) >= min;
  }, [min, viewMonth, viewYear]);

  const canGoNextMonth = useMemo(() => {
    if (!max) return true;
    return toIsoDate(viewYear, viewMonth + 1, 1) <= max;
  }, [max, viewMonth, viewYear]);

  const canGoPrevYear = useMemo(() => {
    if (!min) return true;
    return toIsoDate(viewYear - 1, 12, 31) >= min;
  }, [min, viewYear]);

  const canGoNextYear = useMemo(() => {
    if (!max) return true;
    return toIsoDate(viewYear + 1, 1, 1) <= max;
  }, [max, viewYear]);

  const canPickToday = Boolean((!min || today >= min) && (!max || today <= max));
  const ariaInvalid = rest['aria-invalid'];

  function shiftViewMonth(delta: number) {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  }

  function shiftViewYear(delta: number) {
    setViewYear((y) => y + delta);
  }

  function selectDate(iso: string) {
    onValueChange(iso);
    setOpen(false);
  }

  function handleDayKeyDown(e: React.KeyboardEvent, iso: string) {
    let delta = 0;
    if (e.key === 'ArrowLeft') delta = -1;
    else if (e.key === 'ArrowRight') delta = 1;
    else if (e.key === 'ArrowUp') delta = -7;
    else if (e.key === 'ArrowDown') delta = 7;
    else return;

    e.preventDefault();
    const nextIso = addDaysIso(iso, delta);
    if ((min && nextIso < min) || (max && nextIso > max)) return;
    const nextParsed = parseIsoDate(nextIso);
    if (nextParsed && (nextParsed.year !== viewYear || nextParsed.month !== viewMonth)) {
      setViewYear(nextParsed.year);
      setViewMonth(nextParsed.month);
    }
    setFocusedIso(nextIso);
    requestAnimationFrame(() => {
      const btn = gridRef.current?.querySelector<HTMLButtonElement>(`button[data-iso="${nextIso}"]`);
      btn?.focus();
    });
  }

  const dayRows = useMemo(() => {
    const rows: CalendarCell[][] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
  }, [cells]);

  const monthRows = useMemo(() => {
    const rows: Array<Array<{ label: (typeof MONTHS)[number]; month: number }>> = [];
    for (let i = 0; i < MONTHS.length; i += 3) {
      rows.push(MONTHS.slice(i, i + 3).map((label, j) => ({ label, month: i + j + 1 })));
    }
    return rows;
  }, []);

  const canGoPrev = mode === 'days' ? canGoPrevMonth : canGoPrevYear;
  const canGoNext = mode === 'days' ? canGoNextMonth : canGoNextYear;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        data-slot="date-picker-trigger"
        type="button"
        id={id}
        name={name}
        disabled={disabled}
        aria-label={rest['aria-label'] ?? (id ? undefined : 'Pick a date')}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={rest['aria-describedby']}
        className={cn(
          variant === 'field'
            ? 'select-field flex w-full min-w-0 items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50'
            : 'press inline-flex h-9 min-h-0 min-w-0 items-center justify-center rounded-xl border px-3 text-label transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        style={
          variant === 'chip'
            ? {
                backgroundColor: chipActive ? 'var(--accent)' : 'var(--bg-surface)',
                color: chipActive ? 'var(--accent-fg)' : 'var(--text-primary)',
                borderColor: chipActive ? 'var(--accent)' : 'var(--border-subtle)',
                ...style,
              }
            : style
        }
      >
        {variant === 'field' ? (
          <>
            <span
              className="truncate tabular-nums"
              style={parsedValue ? undefined : { color: 'var(--text-muted)' }}
            >
              {parsedValue ? formatFieldDate(value) : placeholder}
            </span>
            <CalendarIcon className="h-4 w-4 shrink-0" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
          </>
        ) : (
          <span className="tabular-nums">{chipLabel ?? 'Other'}</span>
        )}
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          className="pointer-events-auto z-[200] outline-none"
          side="bottom"
          align={align}
          sideOffset={8}
          collisionPadding={12}
        >
          <Popover.Popup
            aria-label="Calendar"
            className="popover-surface w-[18.25rem] max-w-[calc(100vw-1.5rem)] p-3"
          >
            {/* Month / year header */}
            <div className="mb-2 flex items-center justify-between gap-1">
              <Button
                type="button"
                disabled={!canGoPrev}
                onClick={() => (mode === 'days' ? shiftViewMonth(-1) : shiftViewYear(-1))}
                aria-label={mode === 'days' ? 'Previous month' : 'Previous year'}
                className="flex h-9 min-h-0 w-9 min-w-0 items-center justify-center rounded-xl transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)] disabled:opacity-30"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                onClick={() => setMode((m) => (m === 'days' ? 'months' : 'days'))}
                aria-label={mode === 'days' ? 'Choose month and year' : 'Back to days'}
                className="inline-flex h-9 min-h-0 min-w-0 items-center gap-1 rounded-xl px-2.5 text-label font-semibold tabular-nums transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-primary)' }}
              >
                <span>{mode === 'days' ? formatMonthTitle(viewYear, viewMonth) : viewYear}</span>
                <ChevronDown
                  className={cn('h-3.5 w-3.5 transition-transform duration-150 motion-reduce:transition-none', mode === 'months' && 'rotate-180')}
                  aria-hidden="true"
                  style={{ color: 'var(--text-muted)' }}
                />
              </Button>
              <Button
                type="button"
                disabled={!canGoNext}
                onClick={() => (mode === 'days' ? shiftViewMonth(1) : shiftViewYear(1))}
                aria-label={mode === 'days' ? 'Next month' : 'Next year'}
                className="flex h-9 min-h-0 w-9 min-w-0 items-center justify-center rounded-xl transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)] disabled:opacity-30"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="h-[15.75rem]">
              {mode === 'days' ? (
                <div ref={gridRef} role="grid" aria-label={formatMonthTitle(viewYear, viewMonth)} className="flex h-full flex-col gap-0.5">
                  {/* Weekday labels */}
                  <div role="row" className="mb-0.5 grid h-6 shrink-0 grid-cols-7 items-center text-center">
                    {WEEKDAYS.map((day) => (
                      <span key={day} role="columnheader" className="text-caption font-medium" style={{ color: 'var(--text-muted)' }}>
                        {day}
                      </span>
                    ))}
                  </div>

                  {/* Days grid (always 6 weeks) */}
                  {dayRows.map((row) => (
                    <div key={row[0].iso} role="row" className="grid grid-cols-7 gap-0.5">
                      {row.map((cell) => {
                        const isSelected = cell.iso === value;
                        const isToday = cell.iso === today;
                        const isTabStop = cell.iso === focusedIso;
                        return (
                          <div key={cell.iso} role="gridcell">
                            <Button
                              type="button"
                              data-iso={cell.iso}
                              disabled={cell.disabled}
                              tabIndex={isTabStop ? 0 : -1}
                              aria-label={formatFieldDate(cell.iso)}
                              aria-pressed={isSelected}
                              onClick={() => selectDate(cell.iso)}
                              onKeyDown={(e) => handleDayKeyDown(e, cell.iso)}
                              className={cn(
                                'flex h-9 min-h-0 w-full min-w-0 items-center justify-center rounded-xl text-label tabular-nums transition-colors duration-100',
                                !isSelected && !cell.disabled && '[@media(hover:hover)]:hover:bg-[var(--bg-hover)]',
                                cell.disabled && 'cursor-not-allowed opacity-25',
                                !cell.inMonth && !isSelected && !cell.disabled && 'opacity-40',
                              )}
                              style={
                                isSelected
                                  ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)', fontWeight: 700 }
                                  : isToday
                                    ? {
                                        color: 'var(--accent-text)',
                                        boxShadow: 'inset 0 0 0 1px var(--accent-border)',
                                        fontWeight: 600,
                                      }
                                    : { color: 'var(--text-primary)' }
                              }
                            >
                              {cell.day}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : (
                /* Quick month/year grid locked to the exact same height as the 6-week day grid */
                <div role="grid" aria-label={`Months in ${viewYear}`} className="grid h-full grid-rows-4 gap-2 py-1">
                  {monthRows.map((row) => (
                    <div key={row[0].month} role="row" className="grid grid-cols-3 gap-2">
                      {row.map(({ label, month: m }) => {
                        const monthStart = toIsoDate(viewYear, m, 1);
                        const monthEnd = toIsoDate(viewYear, m + 1, 0);
                        const monthDisabled = Boolean((min && monthEnd < min) || (max && monthStart > max));
                        const isActiveMonth = parsedValue?.year === viewYear && parsedValue?.month === m;
                        const isCurrentViewMonth = viewMonth === m;
                        const isTodayMonth = todayParsed.year === viewYear && todayParsed.month === m;
                        return (
                          <div key={label} role="gridcell" className="h-full">
                            <Button
                              type="button"
                              disabled={monthDisabled}
                              aria-pressed={isActiveMonth}
                              onClick={() => {
                                setViewMonth(m);
                                setMode('days');
                              }}
                              className={cn(
                                'flex h-full min-h-0 w-full min-w-0 items-center justify-center rounded-xl text-label transition-colors duration-100',
                                !isActiveMonth && !monthDisabled && '[@media(hover:hover)]:hover:bg-[var(--bg-hover)]',
                                monthDisabled && 'cursor-not-allowed opacity-25',
                              )}
                              style={
                                isActiveMonth
                                  ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)', fontWeight: 700 }
                                  : isTodayMonth
                                    ? {
                                        color: 'var(--accent-text)',
                                        boxShadow: 'inset 0 0 0 1px var(--accent-border)',
                                        fontWeight: 600,
                                      }
                                    : isCurrentViewMonth
                                      ? { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)', fontWeight: 600 }
                                      : { color: 'var(--text-primary)' }
                              }
                            >
                              {label}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quiet footer with Today jump */}
            {canPickToday && value !== today && (
              <div
                className="mt-2 flex items-center justify-end border-t pt-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Button
                  type="button"
                  onClick={() => selectDate(today)}
                  className="h-9 min-h-0 min-w-0 rounded-xl px-2.5 text-caption font-semibold transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--accent-text)' }}
                >
                  Jump to today
                </Button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
