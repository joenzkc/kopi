import { useEffect, useState } from 'react';
import { ChevronLeft, Plus } from 'lucide-react';
import type { ActualAccount, EnrichedHolding, PriceHistory, PriceHistoryRange } from '@shared/types';
import { apiFetch } from '../../lib/api';
import { useFinancialValues } from '../../lib/valueVisibility';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { SymbolTile } from './parts';
import { TYPE_META, visibleUnits } from './format';

const periods: PriceHistoryRange[] = ['1D', '1W', '1M', '1Y'];
const labels = { '1D': 'day', '1W': 'week', '1M': 'month', '1Y': 'year' };
function chartDate(time: number, range: PriceHistoryRange) {
  return new Intl.DateTimeFormat('en-SG', range === '1D' ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', ...(range === '1Y' ? { year: '2-digit' } : {}) }).format(time);
}

export function AssetDetailView({ holding, positions, accounts, baseCurrency, onBack, onEdit, onAdd }: {
  holding: EnrichedHolding;
  positions: EnrichedHolding[];
  accounts: ActualAccount[];
  baseCurrency: string;
  onBack: () => void;
  onEdit: (holding: EnrichedHolding) => void;
  onAdd: (holding: EnrichedHolding) => void;
}) {
  const [range, setRange] = useState<PriceHistoryRange>('1M');
  const [history, setHistory] = useState<PriceHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const { valuesHidden, formatMoney, formatPrice, formatPct } = useFinancialValues();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null); setHistory(null); setActive(null);
    apiFetch<PriceHistory>(`/api/portfolio/holdings/${encodeURIComponent(holding.id)}/history?range=${range}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setHistory(data); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Price history is unavailable.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [holding.id, holding.provider_id, holding.asset_type, range, retry]);

  const points = history?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const selected = points[active ?? points.length - 1];
  const quoteCurrency = history?.currency || holding.priceCurrency;
  const change = first && last ? last.price - first.price : null;
  const positive = (change ?? 0) >= 0;
  const ink = positive ? 'var(--positive)' : 'var(--negative)';
  const prices = points.map((point) => point.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const padding = Math.max((high - low) * 0.15, (last?.price ?? 1) * 0.0005);
  const minimum = low - padding;
  const maximum = high + padding;
  const x = (index: number) => 8 + ((points[index].time - first.time) / (last.time - first.time || 1)) * 624;
  const y = (index: number) => 16 + (1 - (points[index].price - minimum) / (maximum - minimum || 1)) * 208;
  const path = points.map((_, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(2)},${y(index).toFixed(2)}`).join(' ');
  const accountName = (id: string | null) => accounts.find((account) => account.id === id)?.name || (id ? 'Account unavailable' : 'Not linked');

  return <div className="flex flex-col gap-6">
    <Button type="button" onClick={onBack} className="-ml-2 flex min-h-11 items-center gap-1 self-start rounded-lg px-2 text-label" style={{ color: 'var(--text-secondary)' }}><ChevronLeft aria-hidden="true" className="h-4 w-4" />Investments</Button>
    <header className="flex items-center gap-3"><SymbolTile symbol={holding.symbol} tile={TYPE_META[holding.asset_type].tile} /><div className="min-w-0"><h2 className="break-words text-heading">{holding.name}</h2><p className="break-words text-caption" style={{ color: 'var(--text-muted)' }}>{holding.symbol}</p></div></header>
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] xl:gap-10">
    <section aria-label="Price chart" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-24 flex-col gap-1">
        <p className="text-display tabular-nums">{selected ? formatPrice(selected.price, quoteCurrency) : holding.price !== null ? formatPrice(holding.price, holding.priceCurrency) : 'Price unavailable'}</p>
        {active !== null && selected ? <p className="text-label tabular-nums" style={{ color: 'var(--text-muted)' }}>{new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' }).format(selected.time)}</p>
          : change !== null && first ? <p className="text-label tabular-nums" style={{ color: ink }}>{change >= 0 ? '+' : '−'}{formatPrice(Math.abs(change), quoteCurrency)} ({formatPct(change / first.price * 100)}) over this {labels[range]}</p> : null}
        {history && last && active === null && <p className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>As of {new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' }).format(last.time)}</p>}
      </div>
      {loading ? <Skeleton className="h-60 rounded-2xl xl:h-96" /> : error ? <div className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-2xl p-5 text-center xl:min-h-96" style={{ backgroundColor: 'var(--bg-surface)' }}><p role="status" className="text-body" style={{ color: 'var(--text-muted)' }}>{error}</p><Button type="button" variant="secondary" onClick={() => setRetry((value) => value + 1)} className="min-h-11 rounded-xl px-4 text-label">Retry chart</Button></div>
        : points.length >= 2 ? <div>
          <svg viewBox="0 0 640 240" preserveAspectRatio="none" className="h-60 w-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-text)] xl:h-96" style={{ touchAction: 'pan-y' }}
            role="slider" tabIndex={0} aria-label="Price history. Use the left and right arrow keys to explore prices."
            aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={active ?? points.length - 1}
            aria-valuetext={selected ? `${formatPrice(selected.price, quoteCurrency)}, ${new Date(selected.time).toLocaleString('en-SG')}` : undefined}
            onPointerMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const time = first.time + Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) * (last.time - first.time);
              let closest = 0;
              for (let index = 1; index < points.length; index++) if (Math.abs(points[index].time - time) < Math.abs(points[closest].time - time)) closest = index;
              setActive(closest);
            }}
            onPointerLeave={() => setActive(null)} onPointerCancel={() => setActive(null)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return;
              event.preventDefault();
              if (event.key === 'Escape') setActive(null);
              else setActive((index) => event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : Math.max(0, Math.min(points.length - 1, (index ?? points.length - 1) + (event.key === 'ArrowRight' ? 1 : -1))));
            }}>
            {[48, 120, 192].map((line) => <line key={line} x1="8" x2="632" y1={line} y2={line} stroke="var(--border-subtle)" vectorEffect="non-scaling-stroke" />)}
            <path d={path} fill="none" stroke={ink} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            {active !== null && points[active] && <><line x1={x(active)} x2={x(active)} y1="8" y2="232" stroke="var(--text-muted)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" /><circle cx={x(active)} cy={y(active)} r="5" fill={ink} /></>}
          </svg>
          <div aria-hidden="true" className="flex justify-between gap-3 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}><span>{chartDate(first.time, range)}</span><span>{chartDate(last.time, range)}</span></div>
        </div> : <p className="py-10 text-body" style={{ color: 'var(--text-muted)' }}>Not enough price history to draw a chart.</p>}
      <div role="group" aria-label="Chart period" className="flex gap-2">{periods.map((period) => <Button key={period} type="button" aria-pressed={range === period} onClick={() => setRange(period)} className="min-h-11 min-w-11 rounded-lg px-3 text-label" style={{ color: range === period ? 'var(--accent-text)' : 'var(--text-muted)', backgroundColor: range === period ? 'var(--bg-subtle)' : undefined }}>{period}</Button>)}</div>
      {history && <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Prices in {history.currency} · {history.source}{history.stale ? ' · Cached history' : ''}</p>}
    </section>
    <section aria-label="Your holdings" className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-8">
      <h3 className="text-heading">Your holdings</h3>
      {positions.length ? <div className="divide-y rounded-2xl px-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>{positions.map((position) => <div key={position.id} className="flex flex-col gap-3 py-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-3"><h4 className="min-w-0 break-words text-body font-semibold">{accountName(position.actual_account_id)}</h4><Button type="button" onClick={() => onEdit(position)} aria-label={`Edit holding in ${accountName(position.actual_account_id)}`} className="-my-2 min-h-11 shrink-0 rounded-lg px-2 text-label" style={{ color: 'var(--accent-text)' }}>Edit</Button></div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          {[{ name: position.asset_type === 'crypto' ? 'Units' : 'Shares', value: valuesHidden ? '••••' : visibleUnits(position.quantity) }, { name: 'Average cost', value: position.avg_cost > 0 ? formatPrice(position.avg_cost, position.currency) : 'Not recorded' }, { name: `Value (${baseCurrency})`, value: position.marketValueBase !== null ? formatMoney(position.marketValueBase, baseCurrency) : 'Unavailable' }, { name: 'Total return', value: position.avg_cost > 0 && position.unrealizedPnlBase !== null ? `${formatMoney(position.unrealizedPnlBase, baseCurrency)} (${formatPct(position.unrealizedPnlPct)})` : 'Not available' }].map((cell) => <div key={cell.name} className="min-w-0"><dt className="text-caption" style={{ color: 'var(--text-muted)' }}>{cell.name}</dt><dd className="mt-1 break-words text-body font-semibold tabular-nums">{cell.value}</dd></div>)}
        </dl>
      </div>)}</div> : <p className="text-body" style={{ color: 'var(--text-muted)' }}>You do not currently hold this asset.</p>}
      <Button type="button" variant="default" onClick={() => onAdd(positions[0] || holding)} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl px-4 text-body"><Plus aria-hidden="true" className="h-4 w-4" />{holding.asset_type === 'crypto' ? 'Add crypto' : 'Add stock'}</Button>
    </section>
    </div>
  </div>;
}
