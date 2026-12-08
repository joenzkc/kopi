import { ArrowUpDown, Award, Banknote, Check, ChevronDown, Link2, LineChart, Plus, RefreshCcw } from 'lucide-react';
import type { AssetType, EnrichedHolding } from '@shared/types';
import { HIDDEN_VALUE, useFinancialValues } from '../../lib/valueVisibility';
import { Button } from '@client/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { Menu } from '@client/components/ui/menu';
import { Segmented, SymbolTile } from './parts';
import {
  HOLDING_GROUP_ORDER,
  HOLDING_SORT_OPTIONS,
  TYPE_META,
  changeColor,
  seriesVar,
  visibleUnits,
  type ChangeMode,
  type HoldingSort,
  type PortfolioFilter,
} from './format';

/** "+ Add" menu: the page's only action button (add holding / cash / RSU grant, sync with Actual). */
export function AddMenu({
  onAddHolding,
  onAddCrypto,
  onAddCash,
  onAddRsu,
  onSync,
  syncing,
}: {
  onAddHolding: () => void;
  onAddCrypto: () => void;
  onAddCash: () => void;
  onAddRsu: () => void;
  onSync: () => void;
  syncing: boolean;
}) {
  return (
    <Menu
      trigger={
        <Button type="button" variant="secondary" className="flex h-11 items-center gap-1.5 rounded-full pl-3.5 pr-4 text-label">
          <Plus className="h-4 w-4" />
          Add
        </Button>
      }
      items={[
        { label: 'Add stock', icon: <LineChart />, onSelect: onAddHolding },
        { label: 'Add crypto', icon: <Plus />, onSelect: onAddCrypto },
        { label: 'Add cash', icon: <Banknote />, onSelect: onAddCash },
        { label: 'Add RSU grant', icon: <Award />, onSelect: onAddRsu },
        { type: 'separator' },
        {
          label: syncing ? 'Syncing…' : 'Sync with Actual',
          icon: <RefreshCcw />,
          onSelect: onSync,
          disabled: syncing,
        },
      ]}
    />
  );
}

export function ChangeModeToggle({ value, onChange }: { value: ChangeMode; onChange: (m: ChangeMode) => void }) {
  return (
    <Segmented
      size="sm"
      value={value}
      onChange={onChange}
      ariaLabel="Change shown for each holding"
      options={[
        { value: 'today', label: 'Today' },
        { value: 'all', label: 'All-time' },
      ]}
    />
  );
}

export function SortMenu({ value, onChange }: { value: HoldingSort; onChange: (s: HoldingSort) => void }) {
  const current = HOLDING_SORT_OPTIONS.find((o) => o.value === value) ?? HOLDING_SORT_OPTIONS[0];
  return (
    <Menu
      trigger={
        <Button
          type="button"
          variant="secondary"
          aria-label={`Sort holdings: ${current.label}`}
          className="flex h-11 items-center gap-1.5 rounded-full px-3.5 text-label"
        >
          <ArrowUpDown className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
          <span>{current.short}</span>
        </Button>
      }
      items={HOLDING_SORT_OPTIONS.map((opt) => ({
        label: opt.label,
        icon: value === opt.value ? <Check style={{ color: 'var(--accent-text)' }} /> : <span className="inline-block h-4 w-4" />,
        onSelect: () => onChange(opt.value),
      }))}
    />
  );
}

const PREVIEW_LIMIT = 4;

function sortHoldings(rows: EnrichedHolding[], sort: HoldingSort): EnrichedHolding[] {
  const list = [...rows];
  switch (sort) {
    case 'day':
      return list.sort((a, b) => (b.change24hPct ?? -Infinity) - (a.change24hPct ?? -Infinity) || (b.marketValueBase ?? 0) - (a.marketValueBase ?? 0));
    case 'return':
      return list.sort((a, b) => (b.unrealizedPnlPct ?? -Infinity) - (a.unrealizedPnlPct ?? -Infinity) || (b.marketValueBase ?? 0) - (a.marketValueBase ?? 0));
    case 'name':
      return list.sort((a, b) => (a.name || a.symbol).localeCompare(b.name || b.symbol));
    default:
      return list.sort((a, b) => (b.marketValueBase ?? -Infinity) - (a.marketValueBase ?? -Infinity));
  }
}

/** Holdings grouped by type; collapsible in All view with top-4 preview so long lists stay scannable. */
export function HoldingGroups({
  holdings,
  byType,
  filter,
  mode,
  sort,
  searching,
  hasRsuCard,
  collapsed,
  onToggleGroup,
  expandedPreview,
  onTogglePreview,
  baseCurrency,
  accountMap,
  onOpen,
}: {
  holdings: EnrichedHolding[];
  byType: Record<AssetType, number>;
  filter: PortfolioFilter;
  mode: ChangeMode;
  sort: HoldingSort;
  searching: boolean;
  hasRsuCard: boolean;
  collapsed: Record<string, boolean>;
  onToggleGroup: (type: AssetType) => void;
  expandedPreview: Record<string, boolean>;
  onTogglePreview: (type: AssetType) => void;
  baseCurrency: string;
  accountMap: Map<string, string>;
  onOpen: (h: EnrichedHolding) => void;
}) {
  const { valuesHidden, formatMoney, formatPrice } = useFinancialValues();
  const groups = HOLDING_GROUP_ORDER.filter((t) => filter === 'all' || filter === t)
    .map((type) => ({ type, rows: sortHoldings(holdings.filter((h) => h.asset_type === type), sort) }))
    .filter((g) => g.rows.length > 0);

  const multiSection = filter === 'all' && !searching && (groups.length > 1 || hasRsuCard);

  return (
    <>
      {groups.map((g) => {
        const isOpen = !multiSection || !collapsed[g.type];
        const canCap = multiSection && g.rows.length > PREVIEW_LIMIT;
        const isExpanded = Boolean(expandedPreview[g.type]);
        const shownRows = canCap && !isExpanded ? g.rows.slice(0, PREVIEW_LIMIT) : g.rows;
        const hiddenCount = g.rows.length - shownRows.length;
        const groupSubtotal = searching
          ? g.rows.reduce((sum, h) => sum + (h.marketValueBase ?? 0), 0)
          : (byType[g.type] ?? 0);

        return (
          <Collapsible key={g.type} open={isOpen} onOpenChange={() => multiSection && onToggleGroup(g.type)} asChild>
            <section className="flex flex-col gap-2">
              {multiSection ? (
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-1 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: seriesVar(TYPE_META[g.type].tile) }}
                      />
                      <h2 className="text-heading">{TYPE_META[g.type].label}</h2>
                      <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {g.rows.length}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none"
                        style={{
                          color: 'var(--text-muted)',
                          transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                        }}
                      />
                    </span>
                    <span className="shrink-0 text-body font-semibold tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {formatMoney(groupSubtotal, baseCurrency)}
                    </span>
                  </Button>
                </CollapsibleTrigger>
              ) : (
                <div className="flex min-h-11 items-center justify-between gap-3 px-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: seriesVar(TYPE_META[g.type].tile) }}
                    />
                    <h2 className="text-heading">{TYPE_META[g.type].label}</h2>
                    <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {g.rows.length}
                    </span>
                  </span>
                  <span className="shrink-0 text-body font-semibold tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {formatMoney(groupSubtotal, baseCurrency)}
                  </span>
                </div>
              )}

              <CollapsibleContent className="flex flex-col">
                <div className="flex flex-col rounded-3xl px-4 xl:hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  {shownRows.map((h, i) => (
                    <HoldingRow key={h.id} holding={h} first={i === 0} mode={mode} baseCurrency={baseCurrency} accountMap={accountMap} onOpen={onOpen} />
                  ))}
                  {canCap && (
                    <Button
                      type="button"
                      onClick={() => onTogglePreview(g.type)}
                      className="min-h-11 w-full text-label transition-opacity hover:opacity-80"
                      style={{
                        borderTop: '1px solid var(--border-subtle)',
                        color: isExpanded ? 'var(--text-muted)' : 'var(--accent-text)',
                      }}
                    >
                      {isExpanded ? 'Show fewer' : `Show ${hiddenCount} more ${TYPE_META[g.type].label.toLowerCase()}`}
                    </Button>
                  )}
                </div>

                <div className="hidden rounded-3xl px-5 xl:block" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  <table className="w-full table-fixed text-left text-body" aria-label={`${TYPE_META[g.type].label} holdings`}>
                    <thead style={{ color: 'var(--text-muted)' }}>
                      <tr className="border-b text-caption" style={{ borderColor: 'var(--border-subtle)' }}>
                        <th scope="col" className="w-[28%] py-4 pr-4 font-medium">Asset</th>
                        <th scope="col" className="w-[18%] py-4 pr-4 font-medium">Account</th>
                        <th scope="col" className="w-[12%] py-4 pr-4 text-right font-medium">{g.type === 'cash' ? 'Balance' : 'Quantity'}</th>
                        <th scope="col" className="w-[13%] py-4 pr-4 text-right font-medium">Average cost</th>
                        <th scope="col" className="w-[14%] py-4 pr-4 text-right font-medium">Value ({baseCurrency})</th>
                        <th scope="col" className="w-[15%] py-4 text-right font-medium">{mode === 'today' ? 'Today' : 'Total return'}</th>
                      </tr>
                    </thead>
                    <tbody>{shownRows.map((h, index) => <tr key={h.id} onClick={() => onOpen(h)} className="cursor-pointer transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)] focus-within:bg-[var(--bg-hover)]" style={{ borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)' }}>
                      <th scope="row" className="py-2 pr-4 font-medium">
                        <Button type="button" onClick={(event) => { event.stopPropagation(); onOpen(h); }} className="flex min-h-16 w-full items-center gap-3 rounded-lg text-left">
                          <SymbolTile symbol={h.asset_type === 'cash' ? h.currency : h.symbol} tile={TYPE_META[h.asset_type].tile} />
                          <span className="flex min-w-0 flex-col"><span className="truncate text-body font-semibold">{h.name || h.symbol}</span><span className="text-caption" style={{ color: 'var(--text-muted)' }}>{h.symbol}{h.stale ? ' · Cached' : ''}</span></span>
                        </Button>
                      </th>
                      <td className="py-4 pr-4"><span className="block truncate text-label" style={{ color: 'var(--text-secondary)' }} title={h.actual_account_id ? accountMap.get(h.actual_account_id) : undefined}>{h.actual_account_id ? accountMap.get(h.actual_account_id) || 'Account unavailable' : 'Not linked'}</span></td>
                      <td className="break-words py-4 pr-4 text-right text-label tabular-nums">{valuesHidden ? HIDDEN_VALUE : visibleUnits(h.quantity)}</td>
                      <td className="break-words py-4 pr-4 text-right text-label tabular-nums">{h.asset_type === 'cash' ? '—' : h.avg_cost > 0 ? formatPrice(h.avg_cost, h.currency) : 'Not recorded'}</td>
                      <td className="break-words py-4 pr-4 text-right text-label font-semibold tabular-nums">{h.marketValueBase !== null ? formatMoney(h.marketValueBase, baseCurrency) : 'No quote'}</td>
                      <td className="py-4 text-right"><HoldingChange holding={h} mode={mode} baseCurrency={baseCurrency} /></td>
                    </tr>)}</tbody>
                  </table>
                  {canCap && (
                    <Button
                      type="button"
                      onClick={() => onTogglePreview(g.type)}
                      className="min-h-11 w-full text-label transition-opacity hover:opacity-80"
                      style={{
                        borderTop: '1px solid var(--border-subtle)',
                        color: isExpanded ? 'var(--text-muted)' : 'var(--accent-text)',
                      }}
                    >
                      {isExpanded ? 'Show fewer' : `Show ${hiddenCount} more ${TYPE_META[g.type].label.toLowerCase()}`}
                    </Button>
                  )}
                </div>
              </CollapsibleContent>
            </section>
          </Collapsible>
        );
      })}
    </>
  );
}

function HoldingRow({
  holding: h,
  first,
  mode,
  baseCurrency: cur,
  accountMap,
  onOpen,
}: {
  holding: EnrichedHolding;
  first: boolean;
  mode: ChangeMode;
  baseCurrency: string;
  accountMap: Map<string, string>;
  onOpen: (h: EnrichedHolding) => void;
}) {
  const { valuesHidden, formatMoney } = useFinancialValues();
  const isCash = h.asset_type === 'cash';
  const linkedName = h.actual_account_id ? accountMap.get(h.actual_account_id) || 'Linked' : null;

  const qty = valuesHidden ? HIDDEN_VALUE : visibleUnits(h.quantity);
  const meta = isCash
    ? h.currency !== cur
      ? formatMoney(h.quantity, h.currency)
      : !valuesHidden && h.notes
        ? h.notes
        : 'Cash'
    : `${qty} ${h.asset_type === 'crypto' ? h.symbol : 'sh'}`;

  return (
    <Button
      type="button"
      onClick={() => onOpen(h)}
      className="press flex w-full items-center gap-3 py-3 text-left"
      style={{ borderTop: first ? 'none' : '1px solid var(--border-subtle)' }}
    >
      <SymbolTile symbol={isCash ? h.currency : h.symbol} tile={TYPE_META[h.asset_type].tile} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body">{isCash ? h.name : h.name || h.symbol}</span>
        <span className="flex min-w-0 items-center gap-1 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
          <span className="max-w-[75%] shrink-0 truncate">
            {isCash || h.asset_type === 'crypto' ? meta : `${h.symbol} · ${meta}`}
          </span>
          {linkedName && (
            <span className="flex min-w-0 shrink items-center gap-1" title={`Linked to ${linkedName} in Actual`}>
              <span aria-hidden="true">·</span>
              <Link2 className="h-3 w-3 shrink-0" aria-label="Linked to" />
              <span className="truncate">{linkedName}</span>
            </span>
          )}
          {h.stale && (
            <span className="shrink-0" style={{ color: 'var(--warning)' }}>
              · cached
            </span>
          )}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="text-body font-semibold tabular-nums">{h.marketValueBase !== null ? formatMoney(h.marketValueBase, cur) : 'No quote'}</span>
        <HoldingChange holding={h} mode={mode} baseCurrency={cur} />
      </span>
    </Button>
  );
}

function HoldingChange({ holding: h, mode, baseCurrency }: { holding: EnrichedHolding; mode: ChangeMode; baseCurrency: string }) {
  const { formatPct, formatWhole } = useFinancialValues();
  const signedWhole = (n: number) => {
    const rounded = Math.round(n);
    if (rounded === 0) return formatWhole(0, baseCurrency);
    return `${rounded > 0 ? '+' : '−'}${formatWhole(Math.abs(rounded), baseCurrency)}`;
  };
  let text = h.asset_type === 'cash' ? h.currency : '—';
  let color = 'var(--text-muted)';
  if (h.asset_type !== 'cash' && mode === 'today' && h.dayChangeBase !== null && h.change24hPct !== null) {
    text = `${signedWhole(h.dayChangeBase)} · ${formatPct(h.change24hPct)}`;
    color = changeColor(h.change24hPct);
  } else if (h.asset_type !== 'cash' && mode === 'all') {
    if (h.unrealizedPnlBase !== null && h.avg_cost > 0) {
      text = `${signedWhole(h.unrealizedPnlBase)} · ${formatPct(h.unrealizedPnlPct)}`;
      color = changeColor(h.unrealizedPnlBase);
    } else text = 'No cost basis';
  }
  return <span className="text-caption tabular-nums" style={{ color }}>{text}</span>;
}
