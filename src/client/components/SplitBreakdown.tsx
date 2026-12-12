import { ChevronDown } from 'lucide-react';
import type { EnrichedSubtransaction } from '@shared/types';
import { formatSubtransactionLabel } from '@shared/splits';
import { useFinancialValues } from '../lib/valueVisibility';
import { Button } from '@client/components/ui/button';

export function SplitToggleButton({
  count,
  expanded,
  onToggle,
  controlsId,
  compact = false,
}: {
  count: number;
  expanded: boolean;
  onToggle: () => void;
  controlsId: string;
  compact?: boolean;
}) {
  return (
    <Button
      type="button"
      aria-expanded={expanded}
      aria-controls={controlsId}
      aria-label={expanded ? `Hide ${count} split items` : `Show ${count} split items`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border text-caption font-medium tabular-nums transition-colors duration-150 motion-reduce:transition-none [@media(hover:hover)]:hover:bg-[var(--bg-subtle)] ${
        compact ? 'min-h-7 px-2 py-0.5' : 'min-h-8 px-2.5 py-1'
      }`}
      style={{
        borderColor: expanded ? 'var(--accent-text)' : 'var(--border-subtle)',
        backgroundColor: expanded ? 'var(--accent-soft)' : 'transparent',
        color: expanded ? 'var(--accent-text)' : 'var(--text-secondary)',
      }}
    >
      <span>{count}</span>
      <ChevronDown
        aria-hidden="true"
        className="h-3.5 w-3.5 transition-transform duration-150 motion-reduce:transition-none"
        style={{ transform: expanded ? 'rotate(180deg)' : 'none' }}
      />
    </Button>
  );
}

export function SplitBreakdown({
  id,
  subtransactions,
  parentPayeeName,
  baseCurrency,
  indentClass = 'pl-[3.25rem]',
  className = '',
}: {
  id: string;
  subtransactions: EnrichedSubtransaction[];
  parentPayeeName?: string | null;
  baseCurrency: string;
  indentClass?: string;
  className?: string;
}) {
  const { formatSignedMoney } = useFinancialValues();

  if (!subtransactions.length) return null;

  return (
    <ul
      id={id}
      aria-label="Split items"
      className={`flex flex-col border-t py-1 ${indentClass} ${className}`}
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {subtransactions.map((sub, index) => {
        const { primary, secondary } = formatSubtransactionLabel(sub, parentPayeeName);
        return (
          <li
            key={sub.id || `${id}-${index}`}
            className={`flex items-baseline justify-between gap-3 py-2 ${index > 0 ? 'border-t' : ''}`}
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-caption font-medium" style={{ color: 'var(--text-primary)' }}>
                {primary}
              </span>
              {secondary && (
                <span className="line-clamp-2 text-caption leading-snug" style={{ color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                  {secondary}
                </span>
              )}
            </div>
            <span
              className="shrink-0 text-caption font-medium tabular-nums"
              style={{ color: sub.amount > 0 ? 'var(--positive)' : 'var(--text-secondary)' }}
            >
              {formatSignedMoney(sub.amount / 100, baseCurrency)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
