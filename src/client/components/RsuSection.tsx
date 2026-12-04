import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ArrowRightLeft, ChevronDown, Link2, Pencil, Plus } from 'lucide-react';
import type { EnrichedRsuGrant, EnrichedRsuTranche, RsuEffectiveStatus, RsuSummary } from '@shared/types';
import { HIDDEN_VALUE, useFinancialValues } from '../lib/valueVisibility';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { Progress } from '@client/components/ui/progress';
import { SectionHeader, Segmented, SymbolTile } from './portfolio/parts';
import { TYPE_META, dateParts, formatShortDate, formatVestCountdown, tileVars, visibleUnits } from './portfolio/format';

interface RsuSectionProps {
  grants: EnrichedRsuGrant[];
  summary: RsuSummary;
  baseCurrency: string;
  accountMap: Map<string, string>;
  onAddGrant: () => void;
  onEditGrant: (grant: EnrichedRsuGrant) => void;
  onAddTranche: (grant: EnrichedRsuGrant) => void;
  onEditTranche: (grant: EnrichedRsuGrant, tranche: EnrichedRsuTranche) => void;
  onTransferGrant?: (grant: EnrichedRsuGrant) => void;
  headerAction?: ReactNode;
}

const RSU_TILE = TYPE_META.rsu.tile;
const UPCOMING_PREVIEW = 3;

function statusLabel(status: RsuEffectiveStatus): { label: string; color: string } {
  switch (status) {
    case 'vested':
      return { label: 'Vested', color: 'var(--positive)' };
    case 'sold':
      return { label: 'Sold', color: 'var(--info)' };
    case 'transferred':
      return { label: 'Transferred', color: 'var(--accent-text)' };
    case 'forfeited':
      return { label: 'Forfeited', color: 'var(--negative)' };
    default:
      return { label: 'Upcoming', color: 'var(--text-muted)' };
  }
}

function SubLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-1">
      <span className="text-label" style={{ color: 'var(--text-muted)' }}>
        {children}
      </span>
      {right}
    </div>
  );
}

export function RsuSection({ grants, summary, baseCurrency: cur, accountMap, onAddGrant, onEditGrant, onAddTranche, onEditTranche, onTransferGrant, headerAction }: RsuSectionProps) {
  const { valuesHidden, formatMoney } = useFinancialValues();
  const units = valuesHidden ? () => HIDDEN_VALUE : visibleUnits;
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [upcomingMode, setUpcomingMode] = useState<'preview' | 'year' | 'all'>('preview');
  const [view, setView] = useState<'grants' | 'upcoming' | 'years'>('grants');

  if (grants.length === 0) {
    return (
      <section className="flex flex-col gap-2">
        <SectionHeader title="RSUs" />
        <div className="flex flex-col items-center gap-3 rounded-3xl p-6 text-center" style={{ backgroundColor: 'var(--bg-surface)' }}>
          <p className="text-body">No RSU grants yet</p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
            Add a grant and its vesting schedule to track vested shares, upcoming vests, and yearly totals in {cur}.
          </p>
          <Button type="button" variant="default" onClick={onAddGrant} className="h-11 rounded-full px-5 text-label">
            Add RSU grant
          </Button>
        </div>
      </section>
    );
  }

  const next12mItems = summary.upcomingTranches.filter((t) => t.daysUntilVest <= 365);
  const in12m = next12mItems.length;
  const next = summary.nextVest;
  const nextCd = next ? formatVestCountdown(next.daysUntilVest) : null;
  const headerRight =
    summary.heldValueBase === 0 && summary.unvestedNetValueBase > 0
      ? `${formatMoney(summary.unvestedNetValueBase, cur, true)} unvested`
      : formatMoney(summary.heldValueBase, cur);

  const stats: Array<{ label: string; value: ReactNode; sub: ReactNode; accent?: boolean }> = [
    {
      label: 'Vested & held',
      value: formatMoney(summary.heldValueBase, cur, true),
      sub:
        summary.includedHeldValueBase === summary.heldValueBase
          ? 'Counted in total'
          : summary.includedHeldValueBase === 0
            ? 'Not counted in total'
            : `${formatMoney(summary.includedHeldValueBase, cur, true)} counted`,
    },
    {
      label: 'Unvested',
      value: formatMoney(summary.unvestedNetValueBase, cur, true),
      sub:
        summary.unvestedGrossValueBase > summary.unvestedNetValueBase + 1
          ? `${formatMoney(summary.unvestedGrossValueBase, cur, true)} before tax`
          : 'At today’s price',
    },
    {
      label: 'Next 12 months',
      value: formatMoney(summary.next12mNetValueBase, cur, true),
      sub: `${in12m} vest${in12m === 1 ? '' : 's'}`,
    },
    next && nextCd
      ? {
          label: 'Next vest',
          value: nextCd.label,
          accent: nextCd.soon,
          sub: `${units(next.units)} ${next.symbol} · ${formatShortDate(next.vestDate, false)}`,
        }
      : { label: 'Next vest', value: 'None', sub: 'Fully vested' },
  ];

  const upcoming =
    upcomingMode === 'all'
      ? summary.upcomingTranches
      : upcomingMode === 'year'
        ? next12mItems
        : summary.upcomingTranches.slice(0, UPCOMING_PREVIEW);
  const showYearDividers = upcomingMode !== 'preview' && upcoming.length > 12;
  const hasMidStep = summary.upcomingTranches.length > 12 && in12m > UPCOMING_PREVIEW && in12m < summary.upcomingTranches.length;
  const maxYear = Math.max(1, ...summary.byYear.map((y) => (valuesHidden ? y.units : y.netValueBase)));

  const hasUpcoming = summary.upcomingTranches.length > 0;
  const hasYears = summary.byYear.length > 0;
  const activeView =
    (view === 'upcoming' && !hasUpcoming) || (view === 'years' && !hasYears) ? 'grants' : view;
  const tabOptions: Array<{ value: 'grants' | 'upcoming' | 'years'; label: ReactNode }> = [
    {
      value: 'grants',
      label: (
        <span className="inline-flex items-center justify-center gap-1">
          <span>Grants</span>
          <span className="tabular-nums opacity-70">{grants.length}</span>
        </span>
      ),
    },
    ...(hasUpcoming
      ? [
          {
            value: 'upcoming' as const,
            label: (
              <span className="inline-flex items-center justify-center gap-1">
                <span>Upcoming</span>
                <span className="tabular-nums opacity-70">{summary.upcomingTranches.length}</span>
              </span>
            ),
          },
        ]
      : []),
    ...(hasYears ? [{ value: 'years' as const, label: 'By year' }] : []),
  ];

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <SectionHeader
          title="RSUs"
          right={
            <span className="flex items-center gap-2.5">
              <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {headerRight}
              </span>
              {headerAction}
            </span>
          }
        />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map((s) => (
            <Card key={s.label} variant="flat" className="flex min-w-0 flex-col gap-1 rounded-2xl p-3.5">
              <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                {s.label}
              </span>
              <span className="truncate text-stat tabular-nums" style={s.accent ? { color: 'var(--accent-text)' } : undefined}>
                {s.value}
              </span>
              <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {s.sub}
              </span>
            </Card>
          ))}
        </div>
      </div>

      {tabOptions.length > 1 && (
        <Segmented
          ariaLabel="RSU section view"
          value={activeView}
          onChange={setView}
          surface="surface"
          className="w-full xl:w-auto xl:min-w-[22rem] xl:self-start"
          options={tabOptions}
        />
      )}

      {/* Grants */}
      {activeView === 'grants' && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col rounded-3xl px-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
            {grants.map((g, i) => (
              <GrantRow
                key={g.id}
                grant={g}
                first={i === 0}
                open={Boolean(openIds[g.id])}
                onOpenChange={(o) => setOpenIds((prev) => ({ ...prev, [g.id]: o }))}
                baseCurrency={cur}
                accountMap={accountMap}
                onEditGrant={onEditGrant}
                onAddTranche={onAddTranche}
                onEditTranche={onEditTranche}
                onTransferGrant={onTransferGrant}
              />
            ))}
          </div>
        </div>
      )}

      {/* Upcoming vests */}
      {activeView === 'upcoming' && hasUpcoming && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col rounded-3xl px-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
            {upcoming.map((item, i) => {
              const cd = formatVestCountdown(item.daysUntilVest);
              const { month, day } = dateParts(item.vestDate);
              const year = item.vestDate.slice(0, 4);
              const prevYear = i > 0 ? upcoming[i - 1].vestDate.slice(0, 4) : null;
              const needDivider = showYearDividers && year !== prevYear;
              const grant = grants.find((g) => g.id === item.grantId);
              const tranche = grant?.tranches.find((t) => t.id === item.trancheId);
              return (
                <Fragment key={item.trancheId}>
                  {needDivider && (
                    <div
                      className="pt-3 pb-1 text-caption font-semibold tabular-nums"
                      style={{
                        borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {year}
                    </div>
                  )}
                  <Button
                    type="button"
                    disabled={!grant || !tranche}
                    onClick={() => grant && tranche && onEditTranche(grant, tranche)}
                    className="press flex w-full items-center gap-3 py-3 text-left"
                    style={{ borderTop: i === 0 || needDivider ? 'none' : '1px solid var(--border-subtle)' }}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-[42px] w-[42px] shrink-0 flex-col items-center justify-center rounded-[14px] tabular-nums"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      <span className="text-caption" style={{ color: 'var(--text-muted)', lineHeight: 1 }}>
                        {month}
                      </span>
                      <span className="text-body font-bold" style={{ lineHeight: 1.1 }}>
                        {day}
                      </span>
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body">
                        {item.symbol} · {item.grantName || item.name}
                      </span>
                      <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {units(item.units)} sh
                        {item.netUnits < item.units - 0.001 && ` · ${units(item.netUnits)} after tax`}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className="text-body font-semibold tabular-nums">
                        {item.netValueBase !== null ? formatMoney(item.netValueBase, cur) : '—'}
                      </span>
                      <span className="text-caption" style={{ color: cd.soon ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                        {cd.label}
                      </span>
                    </span>
                  </Button>
                </Fragment>
              );
            })}
            {summary.upcomingTranches.length > UPCOMING_PREVIEW && (
              <div className="flex items-center justify-center gap-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                {upcomingMode === 'preview' && hasMidStep && (
                  <Button
                    type="button"
                    onClick={() => setUpcomingMode('year')}
                    className="min-h-11 flex-1 text-label"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    Show next 12 months ({in12m})
                  </Button>
                )}
                {upcomingMode === 'preview' && !hasMidStep && (
                  <Button
                    type="button"
                    onClick={() => setUpcomingMode('all')}
                    className="min-h-11 flex-1 text-label"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    Show all {summary.upcomingTranches.length}
                  </Button>
                )}
                {upcomingMode === 'year' && (
                  <>
                    <Button
                      type="button"
                      onClick={() => setUpcomingMode('all')}
                      className="min-h-11 flex-1 text-label"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      Show all {summary.upcomingTranches.length}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setUpcomingMode('preview')}
                      className="min-h-11 flex-1 text-label"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Show fewer
                    </Button>
                  </>
                )}
                {upcomingMode === 'all' && (
                  <Button
                    type="button"
                    onClick={() => setUpcomingMode('preview')}
                    className="min-h-11 flex-1 text-label"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    Show fewer
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Vesting by calendar year */}
      {activeView === 'years' && hasYears && (
        <div className="flex flex-col gap-2">
          <SubLabel
            right={
              <span className="flex items-center gap-3 text-caption" style={{ color: 'var(--text-muted)' }}>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tileVars(RSU_TILE).backgroundColor }} />
                  Vested
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tileVars(RSU_TILE).backgroundColor, opacity: 0.4 }} />
                  Upcoming
                </span>
              </span>
            }
          >
            Vesting by year
          </SubLabel>
          <div className="flex flex-col gap-3 rounded-3xl p-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
            {summary.byYear.map((yr) => {
              const total = valuesHidden ? yr.units : yr.netValueBase;
              const vestedWidth = valuesHidden ? 0 : (yr.vestedValueBase / maxYear) * 100;
              const unvestedWidth = valuesHidden ? (total / maxYear) * 100 : (yr.unvestedValueBase / maxYear) * 100;
              return (
                <div key={yr.year} className="grid grid-cols-[2.75rem_1fr_auto] items-center gap-3">
                  <span className="text-label tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {yr.year}
                  </span>
                  <div
                    className="flex h-2 overflow-hidden rounded-full"
                    role="img"
                    aria-label={`${yr.year}: ${visibleUnits(yr.units)} shares, ${formatMoney(yr.vestedValueBase, cur)} vested, ${formatMoney(yr.unvestedValueBase, cur)} upcoming`}
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    {vestedWidth > 0 && (
                      <div style={{ width: `${vestedWidth}%`, backgroundColor: tileVars(RSU_TILE).backgroundColor }} />
                    )}
                    {unvestedWidth > 0 && (
                      <div style={{ width: `${unvestedWidth}%`, backgroundColor: tileVars(RSU_TILE).backgroundColor, opacity: 0.4 }} />
                    )}
                  </div>
                  <span className="text-caption tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {valuesHidden
                      ? `${visibleUnits(yr.units)} sh`
                      : `${visibleUnits(yr.units)} sh · ${formatMoney(yr.netValueBase, cur, true)}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function GrantRow({
  grant: g,
  first,
  open,
  onOpenChange,
  baseCurrency: cur,
  accountMap,
  onEditGrant,
  onAddTranche,
  onEditTranche,
  onTransferGrant,
}: {
  grant: EnrichedRsuGrant;
  first: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseCurrency: string;
  accountMap: Map<string, string>;
  onEditGrant: (grant: EnrichedRsuGrant) => void;
  onAddTranche: (grant: EnrichedRsuGrant) => void;
  onEditTranche: (grant: EnrichedRsuGrant, tranche: EnrichedRsuTranche) => void;
  onTransferGrant?: (grant: EnrichedRsuGrant) => void;
}) {
  const { valuesHidden, formatMoney, formatPrice } = useFinancialValues();
  const units = valuesHidden ? () => HIDDEN_VALUE : visibleUnits;
  const linkedName = g.actual_account_id ? accountMap.get(g.actual_account_id) || 'Linked' : null;
  const vestedPct = Math.min(100, Math.max(0, g.vestedPct));

  const nextTranche = useMemo(
    () => g.tranches.find((t) => t.effectiveStatus === 'unvested') ?? null,
    [g.tranches],
  );

  const tranchesByYear = useMemo(() => {
    const map = new Map<string, EnrichedRsuTranche[]>();
    for (const t of g.tranches) {
      const yr = t.vest_date.slice(0, 4);
      const list = map.get(yr) ?? [];
      list.push(t);
      map.set(yr, list);
    }
    return [...map.entries()];
  }, [g.tranches]);

  const defaultOpenYear = nextTranche
    ? nextTranche.vest_date.slice(0, 4)
    : tranchesByYear[tranchesByYear.length - 1]?.[0];
  const [openYears, setOpenYears] = useState<Record<string, boolean>>({});
  const isYearOpen = (yr: string) => (yr in openYears ? openYears[yr] : yr === defaultOpenYear);

  const collapsedSubtitle =
    vestedPct === 0 && g.unvestedUnits > 0
      ? `${units(g.unvestedUnits)} sh unvested${nextTranche ? ` · Next ${formatShortDate(nextTranche.vest_date, false)} (${units(nextTranche.units)} sh)` : ''}`
      : `${valuesHidden ? HIDDEN_VALUE : `${vestedPct.toFixed(0)}%`} · ${units(g.vestedUnits)}/${units(g.totalUnits)} sh${!g.include_in_total ? ' · excl.' : ''}`;

  const renderTrancheButton = (t: EnrichedRsuTranche) => {
    const st = statusLabel(t.effectiveStatus);
    const cd = formatVestCountdown(t.daysUntilVest);
    return (
      <Button
        key={t.id}
        type="button"
        onClick={() => onEditTranche(g, t)}
        className="press flex w-full items-center gap-3 px-3.5 py-2.5 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body tabular-nums">{formatShortDate(t.vest_date)}</span>
          <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {units(t.units)} sh
            {t.netUnits < t.units - 0.001 && ` · ${units(t.netUnits)} net`}
            {t.vested_price !== null && ` · Vest price ${formatPrice(t.vested_price, g.currency)}`}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="text-body font-semibold tabular-nums">{t.netValueBase !== null ? formatMoney(t.netValueBase, cur) : '—'}</span>
          <span className="text-caption" style={{ color: st.color }}>
            {t.effectiveStatus === 'unvested' ? cd.label : st.label}
          </span>
        </span>
      </Button>
    );
  };

  return (
    <Collapsible open={open} onOpenChange={onOpenChange} style={{ borderTop: first ? 'none' : '1px solid var(--border-subtle)' }}>
      <CollapsibleTrigger asChild>
        <Button type="button" className="press flex w-full items-center gap-3 py-3 text-left">
          <span className="sr-only">{g.symbol} grant, show vesting: </span>
          <SymbolTile symbol={g.symbol} tile={RSU_TILE} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body">{g.grant_name || g.name}</span>
            <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {collapsedSubtitle}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end">
            <span className="text-body font-semibold tabular-nums">
              {g.heldValueBase !== null ? formatMoney(g.heldValueBase, cur) : 'No quote'}
            </span>
            <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {g.unvestedUnits > 0 && g.unvestedNetValueBase !== null ? `+${formatMoney(g.unvestedNetValueBase, cur, true)} unvested` : 'Fully vested'}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 transition-transform duration-200"
            style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transitionTimingFunction: 'var(--ease-out)' }}
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 pb-4">
        {!valuesHidden && (
          <div className="flex flex-col gap-1.5">
            <Progress
              value={vestedPct}
              aria-label={`${vestedPct}% vested`}
              className="bg-[var(--bg-subtle)]"
              indicatorStyle={{ backgroundColor: tileVars(RSU_TILE).backgroundColor }}
            />
            <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {units(g.heldUnits)} held
              {g.transferredUnits > 0 && ` · ${units(g.transferredUnits)} transferred`}
              {g.soldUnits > 0 && ` · ${units(g.soldUnits)} sold`}
              {g.unvestedUnits > 0 && ` · ${units(g.unvestedUnits)} unvested`}
              {g.tax_withhold_pct > 0 && ` · ${g.tax_withhold_pct}% tax est.`} · granted {formatShortDate(g.grant_date)}
              {linkedName && (
                <>
                  {' · '}
                  <Link2 className="inline h-3 w-3 align-[-2px]" aria-label="Linked to" /> {linkedName}
                </>
              )}
            </span>
          </div>
        )}

        {/* Grant actions at the top so users never scroll past 47 rows to edit */}
        {g.heldUnits > 0 && onTransferGrant && (
          <Button
            type="button"
            onClick={() => onTransferGrant(g)}
            className="press flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-label"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            <ArrowRightLeft className="h-4 w-4 shrink-0" />
            Transfer {units(g.heldUnits)} sh to broker
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={() => onEditGrant(g)} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl text-label">
            <Pencil className="h-4 w-4" />
            Edit grant
          </Button>
          <Button type="button" variant="secondary" onClick={() => onAddTranche(g)} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl text-label">
            <Plus className="h-4 w-4" />
            Add vest
          </Button>
        </div>

        {/* Tranches: flat when <= 8, grouped by calendar year when larger */}
        {g.tranches.length <= 8 ? (
          <div className="divider-list overflow-hidden rounded-2xl" style={{ backgroundColor: 'var(--bg-subtle)' }}>
            {g.tranches.map(renderTrancheButton)}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tranchesByYear.map(([yr, rows]) => {
              const yrUnits = rows.reduce((s, t) => s + t.units, 0);
              const yrValue = rows.every((t) => t.netValueBase !== null)
                ? rows.reduce((s, t) => s + (t.netValueBase ?? 0), 0)
                : null;
              return (
                <Collapsible
                  key={yr}
                  open={isYearOpen(yr)}
                  onOpenChange={(o) => setOpenYears((prev) => ({ ...prev, [yr]: o }))}
                  className="overflow-hidden rounded-2xl"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <CollapsibleTrigger asChild>
                    <Button type="button" className="group flex min-h-11 w-full items-center gap-2 px-3.5 text-left">
                      <span className="text-label font-semibold tabular-nums">{yr}</span>
                      <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {rows.length} vest{rows.length === 1 ? '' : 's'} · {units(yrUnits)} sh
                      </span>
                      <span className="ml-auto text-label font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {yrValue !== null ? formatMoney(yrValue, cur, true) : '—'}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                        style={{ color: 'var(--text-muted)' }}
                      />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="divider-list border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    {rows.map(renderTrancheButton)}
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
