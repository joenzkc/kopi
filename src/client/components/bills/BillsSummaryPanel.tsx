import { Plus } from 'lucide-react';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { useFinancialValues } from '../../lib/valueVisibility';

export interface BillsSummaryData {
  activeCount: number;
  dueSoonCount: number;
  monthlyOutflowCents: number;
  monthlyInflowCents: number;
  monthlyNetCents: number;
}

interface BillsSummaryPanelProps {
  summary: BillsSummaryData | null;
  baseCurrency: string;
  /** On phones/tablets, show the "+ New bill" action inside the summary header. */
  onCreate?: () => void;
}

const muted = { color: 'var(--text-muted)' };

/** Flat hairline-divided recurring cashflow summary (no nested cards). */
export function BillsSummaryPanel({ summary, baseCurrency, onCreate }: BillsSummaryPanelProps) {
  const { formatMoney, formatSignedMoney } = useFinancialValues();

  const activeCount = summary?.activeCount ?? 0;
  const dueSoonCount = summary?.dueSoonCount ?? 0;
  const subtitle = summary
    ? `${activeCount} active ${activeCount === 1 ? 'bill' : 'bills'}${dueSoonCount > 0 ? ` · ${dueSoonCount} due within 7 days` : ''}`
    : 'Loading schedule summary…';

  return (
    <Card as="section" variant="flat" aria-label="Recurring cashflow" className="rounded-3xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label" style={muted}>
            Est. monthly outflow
          </p>
          <p className="mt-1 text-display tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {summary ? formatMoney(summary.monthlyOutflowCents / 100, baseCurrency) : '—'}
          </p>
          <p className="mt-1 text-caption tabular-nums text-pretty" style={muted}>
            {subtitle}
          </p>
        </div>
        {onCreate && (
          <Button
            type="button"
            onClick={onCreate}
            variant="default"
            className="flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-label"
          >
            <Plus className="h-4 w-4" />
            New bill
          </Button>
        )}
      </div>

      {summary && (
        <dl className="mt-4 flex flex-col">
          <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              Recurring income
            </dt>
            <dd
              className="text-body font-semibold tabular-nums"
              style={{ color: summary.monthlyInflowCents > 0 ? 'var(--positive)' : 'var(--text-secondary)' }}
            >
              {summary.monthlyInflowCents > 0
                ? `+${formatMoney(summary.monthlyInflowCents / 100, baseCurrency)}`
                : formatMoney(0, baseCurrency)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              Monthly net
            </dt>
            <dd
              className="text-body font-semibold tabular-nums"
              style={{ color: summary.monthlyNetCents > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
            >
              {formatSignedMoney(summary.monthlyNetCents / 100, baseCurrency)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <dt className="text-body" style={muted}>
              Due within 7 days
            </dt>
            <dd
              className="text-body font-semibold tabular-nums"
              style={{ color: dueSoonCount > 0 ? 'var(--warning)' : 'var(--text-secondary)' }}
            >
              {dueSoonCount}
            </dd>
          </div>
        </dl>
      )}
    </Card>
  );
}
