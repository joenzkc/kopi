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
 * Accounts overview summary: net worth, assets vs debt, and budget vs tracking totals.
 * Uses flat hairline-divided rows (no nested cards) and respects hidden-values privacy mode
 * without leaking debt via red colour when values are masked.
 */
export function AccountsSummaryPanel({ stats, baseCurrency, openCount, compact = false }: AccountsSummaryPanelProps) {
  const { formatMoney, valuesHidden } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const compactMoney = (cents: number) => formatMoney(cents / 100, baseCurrency, Math.abs(cents) >= 10_000_000);
  const negColor = (cents: number) => (!valuesHidden && cents < 0 ? 'var(--negative)' : undefined);

  if (compact) {
    return (
      <Card as="section" variant="flat" aria-label="Accounts summary" className="flex flex-col gap-3 rounded-3xl p-5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-label" style={muted}>Net worth</span>
            <span className="text-title tabular-nums" style={{ color: negColor(stats.netWorthCents) }}>
              {money(stats.netWorthCents)}
            </span>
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
            <span className="text-caption" style={muted}>
              Budget · {stats.budgetCount}
            </span>
            <span className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.budgetCents) }}>
              {compactMoney(stats.budgetCents)}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-caption" style={muted}>
              Tracking · {stats.trackingCount}
            </span>
            <span className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.trackingCents) }}>
              {compactMoney(stats.trackingCents)}
            </span>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card as="section" variant="flat" aria-label="Accounts summary" className="flex flex-col gap-5 rounded-3xl p-6">
      <div className="flex flex-col gap-1">
        <span className="text-label" style={muted}>Net worth</span>
        <span className="text-display tabular-nums" style={{ color: negColor(stats.netWorthCents) }}>
          {money(stats.netWorthCents)}
        </span>
        <span className="text-caption tabular-nums" style={muted}>
          {openCount} open account{openCount === 1 ? '' : 's'}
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
            Budget <span className="text-caption tabular-nums">· {stats.budgetCount}</span>
          </dt>
          <dd className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.budgetCents) }}>
            {money(stats.budgetCents)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body" style={muted}>
            Tracking <span className="text-caption tabular-nums">· {stats.trackingCount}</span>
          </dt>
          <dd className="text-body font-semibold tabular-nums" style={{ color: negColor(stats.trackingCents) }}>
            {money(stats.trackingCents)}
          </dd>
        </div>
      </dl>

      <p className="border-t pt-4 text-caption leading-relaxed" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
        Click an account for transactions, or hover any row to manage it. Drag rows between groups to organize.
      </p>
    </Card>
  );
}
