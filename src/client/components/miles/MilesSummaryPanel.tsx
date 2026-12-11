import { ArrowRightLeft, Plus, Ticket } from 'lucide-react';
import type { MilesSummary } from '@shared/types';
import { formatMiles } from '@shared/miles';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { HIDDEN_VALUE, useFinancialValues } from '../../lib/valueVisibility';

interface MilesSummaryPanelProps {
  summary: MilesSummary | null;
  /** Name of the sole airline pool when one exists (e.g. "KrisFlyer"). */
  primaryAirlineName?: string | null;
  canTransfer: boolean;
  canRedeem: boolean;
  /** Shown on phones/tablets (< xl) inside the summary card. */
  onAddPool?: () => void;
  onTransfer?: () => void;
  onRedeem?: () => void;
}

const muted = { color: 'var(--text-muted)' };

/** Flat hairline-divided miles overview (same structure as BillsSummaryPanel; no nested cards). */
export function MilesSummaryPanel({
  summary,
  primaryAirlineName,
  canTransfer,
  canRedeem,
  onAddPool,
  onTransfer,
  onRedeem,
}: MilesSummaryPanelProps) {
  const { valuesHidden } = useFinancialValues();
  const show = (n: number) => (valuesHidden ? HIDDEN_VALUE : formatMiles(n));

  const poolCount = summary?.poolCount ?? 0;
  const belowBlockMiles = summary
    ? Math.max(0, summary.bankEquivalentMiles - summary.bankConvertibleMiles)
    : 0;
  const headingLabel = primaryAirlineName ? `Total ${primaryAirlineName} equivalent` : 'Total equivalent miles';
  const airlineRowLabel = primaryAirlineName ? `In ${primaryAirlineName}` : 'Airline miles';
  const subtitle = summary
    ? `${poolCount} ${poolCount === 1 ? 'pool' : 'pools'} · ${show(summary.usableMilesNow)} mi usable now`
    : 'Loading miles summary…';

  return (
    <Card as="section" variant="flat" aria-label="Miles overview" className="rounded-3xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label" style={muted}>
            {headingLabel}
          </p>
          <p className="mt-1 text-display tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {summary ? show(summary.totalEquivalentMiles) : '—'}
            {summary && !valuesHidden && (
              <span className="ml-1.5 text-heading font-semibold" style={muted}>
                mi
              </span>
            )}
          </p>
          <p className="mt-1 text-caption tabular-nums text-pretty" style={muted}>
            {subtitle}
          </p>
        </div>
        {onAddPool && (
          <Button
            type="button"
            onClick={onAddPool}
            variant="secondary"
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-label"
          >
            <Plus className="h-4 w-4" />
            Add pool
          </Button>
        )}
      </div>

      {summary && (
        <dl className="mt-4 flex flex-col">
          <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              {airlineRowLabel}
            </dt>
            <dd className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {show(summary.airlineMiles)} mi
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              Ready to convert
            </dt>
            <dd
              className="text-body font-semibold tabular-nums"
              style={{ color: summary.bankConvertibleMiles > 0 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
            >
              {show(summary.bankConvertibleMiles)} mi
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t py-2.5 last:pb-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              Below block min.
            </dt>
            <dd className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {show(belowBlockMiles)} mi
            </dd>
          </div>
          {summary.expiringSoonCount > 0 && (
            <div className="flex items-baseline justify-between gap-3 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <dt className="text-body" style={muted}>
                Expiring within 90d
              </dt>
              <dd className="text-body font-semibold tabular-nums" style={{ color: 'var(--warning)' }}>
                {summary.expiringSoonCount} {summary.expiringSoonCount === 1 ? 'pool' : 'pools'}
              </dd>
            </div>
          )}
        </dl>
      )}

      {(onTransfer || onRedeem) && (canTransfer || canRedeem) && (
        <div className="mt-4 flex gap-2 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          {onTransfer && (
            <Button
              type="button"
              variant="secondary"
              disabled={!canTransfer}
              onClick={onTransfer}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-label"
            >
              <ArrowRightLeft className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
              Convert
            </Button>
          )}
          {onRedeem && (
            <Button
              type="button"
              variant="secondary"
              disabled={!canRedeem}
              onClick={onRedeem}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-label"
            >
              <Ticket className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
              Redeem
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
