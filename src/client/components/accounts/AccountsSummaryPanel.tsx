import { useFinancialValues } from '../../lib/valueVisibility';
import { Card } from '@client/components/ui/card';
import type { AccountsOverviewStats } from '../../lib/accountsSummary';

interface AccountsSummaryPanelProps {
  stats: AccountsOverviewStats;
  baseCurrency: string;
  openCount: number;
  /** Compact strip for phones and narrow viewports; full sticky sidebar card on xl+. */
  compact?: boolean;
}

const muted = { color: 'var(--text-muted)' };

/**
 * Accounts overview summary: Actual total balance (matching the rows and group totals),
 * live Invest note when linked holdings differ, Assets/Debt, and On budget / Off budget split.
 */
export function AccountsSummaryPanel({ stats, baseCurrency, openCount, compact = false }: AccountsSummaryPanelProps) {
  const { formatMoney, valuesHidden } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const compactMoney = (cents: number) => formatMoney(cents / 100, baseCurrency, Math.abs(cents) >= 10_000_000);
  const negColor = (cents: number) => (!valuesHidden && cents < 0 ? 'var(--negative)' : undefined);
  const hasLiveDiff = Math.abs(stats.liveNetWorthCents - stats.actualTotalCents) >= 100;

  if (compact) {
    return (
      <Card as="section" variant="flat" aria-label="Accounts summary" className="flex flex-col gap-3 rounded-3xl p-5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-label" style={muted}>Actual total</span>
            <span className="text-title tabular-nums" style={{ color: negColor(stats.actualTotalCents) }}>
              {money(stats.actualTotalCents)}
            </span>
            {hasLiveDiff && (
              <span className="text-caption tabular-nums" style={muted}>
                With live Invest {money(stats.liveNetWorthCents)}
              </span>
            )}
          </div>
          <span className="shrink-0 text-caption tabular-nums" style={muted}>
            {openCount} open
          </span>
        </div>
        <div
          className="grid grid-cols-2 gap-4 border-t pt-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-caption tabular-nums" style={muted}>
              On budget · {stats.onBudgetCount}
            </span>
            <span className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.onBudgetCents) }}>
              {compactMoney(stats.onBudgetCents)}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-caption tabular-nums" style={muted}>
              Off budget · {stats.offBudgetCount}
            </span>
            <span className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.offBudgetCents) }}>
              {compactMoney(stats.offBudgetCents)}
            </span>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card as="section" variant="flat" aria-label="Accounts summary" className="flex flex-col gap-5 rounded-3xl p-6">
      <div className="flex flex-col gap-1">
        <span className="text-label" style={muted}>Actual total</span>
        <span className="text-display tabular-nums" style={{ color: negColor(stats.actualTotalCents) }}>
          {money(stats.actualTotalCents)}
        </span>
        <span className="text-caption tabular-nums" style={muted}>
          {openCount} open account{openCount === 1 ? '' : 's'}
          {hasLiveDiff ? ` · ${money(stats.liveNetWorthCents)} with live Invest` : ''}
        </span>
      </div>

      <dl className="flex flex-col gap-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body" style={muted}>Assets</dt>
          <dd className="text-body font-semibold tabular-nums">{money(stats.assetsCents)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body" style={muted}>Debt</dt>
          <dd className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.debtCents) }}>
            {money(stats.debtCents)}
          </dd>
        </div>
      </dl>

      <dl className="flex flex-col gap-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body" style={muted}>
            On budget <span className="text-caption tabular-nums">· {stats.onBudgetCount}</span>
          </dt>
          <dd className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.onBudgetCents) }}>
            {money(stats.onBudgetCents)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body" style={muted}>
            Off budget <span className="text-caption tabular-nums">· {stats.offBudgetCount}</span>
          </dt>
          <dd className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.offBudgetCents) }}>
            {money(stats.offBudgetCents)}
          </dd>
        </div>
      </dl>
    </Card>
  );
}
