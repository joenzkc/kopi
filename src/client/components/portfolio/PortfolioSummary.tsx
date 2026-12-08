import { ChevronRight } from 'lucide-react';
import type { PortfolioResponse, RsuSummary } from '@shared/types';
import { HIDDEN_VALUE, useFinancialValues } from '../../lib/valueVisibility';
import { Button } from '@client/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { FILTER_ORDER, TYPE_META, formatShortDate, formatVestCountdown, seriesVar, visibleUnits, type AllocationKey, type PortfolioFilter } from './format';

/** Borderless hero like Home: label, display total with muted cents, one change pill. */
export function PortfolioHero({
  totals,
  baseCurrency: cur,
  unvestedRsuValue,
  onShowRsus,
}: {
  totals: PortfolioResponse['totals'] | null;
  baseCurrency: string;
  unvestedRsuValue: number;
  onShowRsus: () => void;
}) {
  const { valuesHidden, formatMoney, formatPct, formatWhole } = useFinancialValues();
  const total = totals?.marketValueBase ?? 0;
  const whole = Math.trunc(total);
  const cents = Math.abs(total - whole).toFixed(2).slice(1);
  const day = totals?.dayChangeBase ?? 0;
  const dayUp = day >= 0;
  const pnl = totals?.unrealizedPnlBase ?? 0;
  const hasCost = (totals?.costBasisBase ?? 0) > 0;

  return (
    <section className="flex flex-col gap-2">
      <span className="text-label" style={{ color: 'var(--text-muted)' }}>
        Investments
      </span>
      <div className="text-display tabular-nums">
        {formatMoney(whole, cur).replace(/\.00$/, '')}
        {!valuesHidden && <span style={{ color: 'var(--text-muted)' }}>{cents}</span>}
      </div>
      {totals && total > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <span
            className="text-caption tabular-nums"
            style={{ color: dayUp ? 'var(--positive)' : 'var(--negative)' }}
          >
            {dayUp ? '+' : '−'}{formatWhole(Math.abs(day), cur)} · {formatPct(totals.dayChangePct)} today
          </span>
          {hasCost && (
            <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {pnl >= 0 ? '+' : '−'}
              {formatWhole(Math.abs(pnl), cur)} ({formatPct(totals.unrealizedPnlPct)}) all-time
            </span>
          )}
        </div>
      )}
      {unvestedRsuValue > 0 && (
        <Button
          type="button"
          onClick={onShowRsus}
          className="-mx-1 flex items-center gap-0.5 self-start rounded-lg px-1 text-label tabular-nums transition-opacity duration-150 hover:opacity-80"
          style={{ color: 'var(--text-muted)' }}
        >
          Plus {formatMoney(unvestedRsuValue, cur, true)} in unvested RSUs
          <ChevronRight className="h-4 w-4" />
        </Button>
      )}
    </section>
  );
}

export interface AllocationSlice {
  key: AllocationKey;
  value: number;
  count: number;
}

/** Sticky proportional allocation bar + asset-type filter chips: legend and navigation in one compact rail. */
export function PortfolioFilterRail({
  slices,
  filter,
  onFilter,
}: {
  slices: AllocationSlice[];
  filter: PortfolioFilter;
  onFilter: (f: PortfolioFilter) => void;
}) {
  const { valuesHidden } = useFinancialValues();
  const byKey = new Map(slices.map((s) => [s.key, s]));
  const visible = FILTER_ORDER
    .map((key) => byKey.get(key))
    .filter((s): s is AllocationSlice => Boolean(s && (s.count > 0 || s.value > 0 || filter === s.key)));

  if (visible.length <= 1 && filter === 'all') return null;

  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const barSlices = [...visible].filter((s) => s.value > 0).sort((a, b) => b.value - a.value);

  const scrollChipIntoView = (el: HTMLElement) => {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  };

  return (
    <div
      className="sticky top-0 z-10 -mx-5 flex flex-col gap-2.5 px-5 py-2.5 backdrop-blur-md md:-mx-10 md:px-10"
      style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 88%, transparent)' }}
    >
      {!valuesHidden && total > 0 && barSlices.length > 0 && (
        <div
          className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full"
          role="img"
          aria-label={`Allocation: ${barSlices.map((s) => `${TYPE_META[s.key].label} ${Math.round((s.value / total) * 100)}%`).join(', ')}`}
        >
          {barSlices.map((s) => (
            <div
              key={s.key}
              className="h-full transition-opacity duration-200"
              style={{
                width: `${(s.value / total) * 100}%`,
                backgroundColor: seriesVar(TYPE_META[s.key].tile),
                opacity: filter === 'all' || filter === s.key ? 1 : 0.22,
              }}
            />
          ))}
        </div>
      )}

      <RadioGroup
        value={filter}
        onValueChange={(v) => onFilter(v as PortfolioFilter)}
        aria-label="Filter investments by type"
        className="no-scrollbar chip-scroll-mask -mx-5 flex gap-1.5 overflow-x-auto pl-5 pr-10 md:mx-0 md:flex-wrap md:px-0"
      >
        <RadioGroupItem
          value="all"
          onClick={(e) => scrollChipIntoView(e.currentTarget)}
          className="flex h-10 min-h-0 min-w-[3.25rem] shrink-0 items-center justify-center rounded-full px-4 text-label transition-colors duration-150"
          style={{
            backgroundColor: filter === 'all' ? 'var(--accent)' : 'var(--bg-surface)',
            color: filter === 'all' ? 'var(--accent-fg)' : 'var(--text-secondary)',
          }}
        >
          All
        </RadioGroupItem>
        {visible.map((s) => {
          const on = filter === s.key;
          const pct = total > 0 && s.value > 0 ? (s.value / total) * 100 : null;
          const badge = !valuesHidden && pct !== null
            ? pct < 1 ? '<1%' : `${pct.toFixed(0)}%`
            : String(s.count);
          return (
            <RadioGroupItem
              key={s.key}
              value={s.key}
              onClick={(e) => scrollChipIntoView(e.currentTarget)}
              className="flex h-10 min-h-0 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label transition-colors duration-150"
              style={{
                backgroundColor: on ? 'var(--accent)' : 'var(--bg-surface)',
                color: on ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: on ? 'var(--accent-fg)' : seriesVar(TYPE_META[s.key].tile),
                  opacity: on ? 0.7 : 1,
                }}
              />
              <span>{TYPE_META[s.key].label}</span>
              <span className="text-caption tabular-nums" style={{ opacity: on ? 0.78 : 0.65 }}>
                {badge}
              </span>
            </RadioGroupItem>
          );
        })}
      </RadioGroup>
    </div>
  );
}

/** Compact single-card RSU preview shown in the All view; opens the dedicated RSUs tab on tap. */
export function RsuOverviewCard({
  summary,
  baseCurrency: cur,
  onOpen,
}: {
  summary: RsuSummary;
  baseCurrency: string;
  onOpen: () => void;
}) {
  const { valuesHidden, formatMoney } = useFinancialValues();
  const next = summary.nextVest;
  const nextCd = next ? formatVestCountdown(next.daysUntilVest) : null;
  const units = valuesHidden ? () => HIDDEN_VALUE : visibleUnits;
  const subParts: string[] = [
    `${summary.grantCount} grant${summary.grantCount === 1 ? '' : 's'}`,
  ];
  if (summary.unvestedNetValueBase > 0) {
    subParts.push(`+${formatMoney(summary.unvestedNetValueBase, cur, true)} unvested`);
  }
  if (next && nextCd) {
    subParts.push(`Next ${nextCd.label.toLowerCase()} (${units(next.units)} ${next.symbol} · ${formatShortDate(next.vestDate, false)})`);
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-11 items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: seriesVar(TYPE_META.rsu.tile) }} />
          <h2 className="text-heading">RSUs</h2>
        </div>
        <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {summary.heldValueBase === 0 && summary.unvestedNetValueBase > 0
            ? `${formatMoney(summary.unvestedNetValueBase, cur, true)} unvested`
            : formatMoney(summary.heldValueBase, cur)}
        </span>
      </div>
      <Button
        type="button"
        onClick={onOpen}
        className="press flex w-full items-center justify-between gap-3 rounded-3xl p-4 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-medium">Vesting schedule & grants</span>
          <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {subParts.join(' · ')}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
      </Button>
    </section>
  );
}
