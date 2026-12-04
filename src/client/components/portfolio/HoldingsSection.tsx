import { Award, Banknote, Link2, LineChart, Plus, RefreshCcw } from 'lucide-react';
import type { AssetType, EnrichedHolding } from '@shared/types';
import { HIDDEN_VALUE, useFinancialValues } from '../../lib/valueVisibility';
import { Button } from '@client/components/ui/button';
import { Menu } from '@client/components/ui/menu';
import { Segmented, SectionHeader, SymbolTile } from './parts';
import { HOLDING_GROUP_ORDER, TYPE_META, changeColor, visibleUnits, type ChangeMode, type PortfolioFilter } from './format';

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
        <Button type="button" variant="secondary" className="flex h-9 items-center gap-1.5 rounded-full pl-3 pr-3.5 text-label">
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

/** Holdings grouped by type; each group is one card of divider-separated rows. */
export function HoldingGroups({
  holdings,
  byType,
  filter,
  mode,
  baseCurrency,
  accountMap,
  onOpen,
}: {
  holdings: EnrichedHolding[];
  byType: Record<AssetType, number>;
  filter: PortfolioFilter;
  mode: ChangeMode;
  baseCurrency: string;
  accountMap: Map<string, string>;
  onOpen: (h: EnrichedHolding) => void;
}) {
  const { valuesHidden, formatMoney, formatPrice } = useFinancialValues();
  const groups = HOLDING_GROUP_ORDER.filter((t) => filter === 'all' || filter === t)
    .map((type) => ({ type, rows: holdings.filter((h) => h.asset_type === type) }))
    .filter((g) => g.rows.length > 0);

  return (
    <>
      {groups.map((g) => (
        <section key={g.type} className="flex flex-col gap-2">
          <SectionHeader
            title={TYPE_META[g.type].label}
            right={
              <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {formatMoney(byType[g.type] ?? 0, baseCurrency)}
              </span>
            }
          />
          <div className="flex flex-col rounded-3xl px-4 xl:hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
            {g.rows.map((h, i) => (
              <HoldingRow key={h.id} holding={h} first={i === 0} mode={mode} baseCurrency={baseCurrency} accountMap={accountMap} onOpen={onOpen} />
            ))}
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
              <tbody>{g.rows.map((h, index) => <tr key={h.id} onClick={() => onOpen(h)} className="cursor-pointer transition-colors hover:bg-[var(--bg-subtle)] focus-within:bg-[var(--bg-subtle)]" style={{ borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)' }}>
                <th scope="row" className="py-2 pr-4 font-normal">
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
          </div>
        </section>
      ))}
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
