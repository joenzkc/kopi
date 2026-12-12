import { useState } from 'react';
import { Check, ChevronDown, Plus, Trash2 } from 'lucide-react';
import type { ActualCategory, RecentTransaction, SplitItemInput } from '@shared/types';
import { formatSubtransactionLabel } from '@shared/splits';
import { parseAmountCents } from '../lib/amount';
import { useFinancialValues } from '../lib/valueVisibility';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Textarea } from '@client/components/ui/textarea';

export interface SplitDraftItem {
  key: string;
  id?: string;
  amount: string;
  category: string;
  payeeName: string;
  notes: string;
}

let draftCounter = 0;
function nextDraftKey(): string {
  draftCounter += 1;
  return `split-${draftCounter}`;
}

export function createEmptySplitDraft(defaults?: Partial<Omit<SplitDraftItem, 'key'>>): SplitDraftItem {
  return {
    key: nextDraftKey(),
    id: defaults?.id,
    amount: defaults?.amount ?? '',
    category: defaults?.category ?? '',
    payeeName: defaults?.payeeName ?? '',
    notes: defaults?.notes ?? '',
  };
}

/** Converts an existing split transaction's subtransactions into editable draft rows. */
export function draftsFromTransaction(transaction: RecentTransaction): SplitDraftItem[] {
  const parentDirection: 'out' | 'in' = transaction.amount < 0 ? 'out' : 'in';
  const parentPayeeNorm = transaction.payeeName.trim().toLowerCase();
  return (transaction.subtransactions || []).map((sub) => {
    const signedByDirection = parentDirection === 'out' ? -sub.amount : sub.amount;
    const subPayee = sub.payeeName?.trim() || '';
    const distinctPayee = subPayee && subPayee.toLowerCase() !== parentPayeeNorm ? subPayee : '';
    return createEmptySplitDraft({
      id: sub.id,
      amount: (signedByDirection / 100).toFixed(2),
      category: sub.category ?? '',
      payeeName: distinctPayee,
      notes: sub.notes ?? '',
    });
  });
}

/** Starts a 2-row split from an unsplit transaction's existing category and notes. */
export function createInitialSplitDrafts(initial?: { category?: string; notes?: string }): SplitDraftItem[] {
  return [
    createEmptySplitDraft({ category: initial?.category ?? '', notes: initial?.notes ?? '' }),
    createEmptySplitDraft({ category: initial?.category ?? '' }),
  ];
}

function parseDraftSignedCents(raw: string, direction: 'out' | 'in'): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = parseAmountCents(trimmed);
  if (parsed === null) return null;
  return direction === 'out' ? -parsed : parsed;
}

export interface SplitAllocationStats {
  allocatedCents: number;
  remainingCents: number;
  hasInvalidAmount: boolean;
  hasEmptyAmount: boolean;
  isBalanced: boolean;
}

export function splitAllocationStats(
  items: SplitDraftItem[],
  totalCents: number,
  direction: 'out' | 'in',
): SplitAllocationStats {
  let allocatedCents = 0;
  let hasInvalidAmount = false;
  let hasEmptyAmount = false;

  for (const item of items) {
    if (!item.amount.trim()) {
      hasEmptyAmount = true;
      continue;
    }
    const cents = parseDraftSignedCents(item.amount, direction);
    if (cents === null) {
      hasInvalidAmount = true;
    } else {
      allocatedCents += cents;
    }
  }

  const remainingCents = totalCents - allocatedCents;
  return {
    allocatedCents,
    remainingCents,
    hasInvalidAmount,
    hasEmptyAmount,
    isBalanced: !hasInvalidAmount && items.length >= 2 && remainingCents === 0,
  };
}

export function draftsToSplitInputs(items: SplitDraftItem[], direction: 'out' | 'in'): SplitItemInput[] | null {
  if (items.length < 2) return null;
  const out: SplitItemInput[] = [];
  for (const item of items) {
    const cents = parseDraftSignedCents(item.amount, direction);
    if (cents === null) return null;
    out.push({
      ...(item.id ? { id: item.id } : {}),
      amount: cents,
      category: item.category || null,
      payeeName: item.payeeName.trim() || null,
      notes: item.notes.trim() || null,
    });
  }
  return out;
}

/** Normalized fingerprint so forms can reliably detect whether split rows changed. */
export function splitDraftSignature(items: SplitDraftItem[], direction: 'out' | 'in'): string {
  return JSON.stringify(
    items.map((item) => ({
      id: item.id ?? null,
      amount: parseDraftSignedCents(item.amount, direction),
      category: item.category || null,
      payeeName: item.payeeName.trim() || null,
      notes: item.notes.trim() || null,
    })),
  );
}

export interface SplitEditorProps {
  items: SplitDraftItem[];
  onChange: (next: SplitDraftItem[]) => void;
  totalCents: number;
  direction: 'out' | 'in';
  categories: ActualCategory[];
  showCategory: boolean;
  baseCurrency: string;
  parentPayeeName?: string | null;
  disabled?: boolean;
  readOnly?: boolean;
  readOnlyNote?: string;
  onRemoveSplit?: () => void;
  onMatchTotalToSum?: (sumCents: number) => void;
  compact?: boolean;
}

export function SplitEditor({
  items,
  onChange,
  totalCents,
  direction,
  categories,
  showCategory,
  baseCurrency,
  parentPayeeName,
  disabled = false,
  readOnly = false,
  readOnlyNote,
  onRemoveSplit,
  onMatchTotalToSum,
  compact = false,
}: SplitEditorProps) {
  const { formatMoney, formatSignedMoney } = useFinancialValues();
  const stats = splitAllocationStats(items, totalCents, direction);

  // When opening an existing split (all amounts filled), start collapsed as a scannable receipt;
  // when starting a brand-new split (blank amounts), open the first blank item immediately.
  const [expandedKey, setExpandedKey] = useState<string | null>(() => {
    if (readOnly) return null;
    const firstBlank = items.find((item) => !item.amount.trim());
    return firstBlank ? firstBlank.key : null;
  });

  const remainingInDirection = direction === 'out' ? -stats.remainingCents : stats.remainingCents;
  const sumInDirection = direction === 'out' ? -stats.allocatedCents : stats.allocatedCents;
  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));

  const updateItem = (key: string, patch: Partial<Omit<SplitDraftItem, 'key'>>) => {
    onChange(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const removeItem = (key: string) => {
    if (items.length <= 2) return;
    onChange(items.filter((item) => item.key !== key));
    if (expandedKey === key) setExpandedKey(null);
  };

  const addItem = () => {
    const lastCategory = items[items.length - 1]?.category ?? '';
    const prefill = remainingInDirection > 0 ? (remainingInDirection / 100).toFixed(2) : '';
    const created = createEmptySplitDraft({ amount: prefill, category: lastCategory });
    onChange([...items, created]);
    setExpandedKey(created.key);
  };

  const fillRemaining = (key: string) => {
    const current = items.find((item) => item.key === key);
    if (!current) return;
    const currentCents = parseDraftSignedCents(current.amount, direction) ?? 0;
    const targetSigned = currentCents + stats.remainingCents;
    const targetInDir = direction === 'out' ? -targetSigned : targetSigned;
    updateItem(key, { amount: (targetInDir / 100).toFixed(2) });
  };

  const renderSummaryRow = (item: SplitDraftItem, idx: number, interactive: boolean, isExpanded: boolean) => {
    const parsedCents = parseDraftSignedCents(item.amount, direction);
    const hasAmount = item.amount.trim().length > 0 && parsedCents !== null;
    const catLabel = showCategory
      ? item.category
        ? catNameMap.get(item.category) ?? 'Current category'
        : 'Uncategorized'
      : null;

    const subPayee = item.payeeName.trim();
    const note = item.notes.trim();
    const primary = subPayee || note || catLabel || `Item ${idx + 1}`;
    const bodyNote = subPayee && note ? note : null;

    const amountDisplay = !hasAmount
      ? 'Set amount'
      : readOnly
        ? formatSignedMoney(parsedCents / 100, baseCurrency)
        : formatMoney(Math.abs(parsedCents) / 100, baseCurrency);

    const content = (
      <>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-baseline justify-between gap-3">
            <span
              className="min-w-0 truncate text-body font-medium"
              style={{ color: subPayee || note ? 'var(--text-primary)' : 'var(--text-secondary)' }}
            >
              {primary}
            </span>
            <span
              className="shrink-0 text-body font-semibold tabular-nums"
              style={{
                color: !hasAmount
                  ? 'var(--warning)'
                  : parsedCents !== null && parsedCents > 0
                    ? 'var(--positive)'
                    : 'var(--text-primary)',
              }}
            >
              {amountDisplay}
            </span>
          </div>
          {bodyNote && (
            <p
              className="line-clamp-2 text-caption leading-snug"
              style={{ color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}
            >
              {bodyNote}
            </p>
          )}
          {catLabel && (
            <span
              className="text-caption"
              style={{ color: !item.category ? 'var(--warning)' : 'var(--text-muted)' }}
            >
              {catLabel}
            </span>
          )}
        </div>
        {interactive && (
          <ChevronDown
            aria-hidden="true"
            className="mt-1 h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none"
            style={{
              color: isExpanded ? 'var(--accent-text)' : 'var(--text-muted)',
              transform: isExpanded ? 'rotate(180deg)' : 'none',
            }}
          />
        )}
      </>
    );

    if (!interactive) {
      return (
        <div className="flex items-start gap-2.5 px-3.5 py-3">
          {content}
        </div>
      );
    }

    return (
      <Button
        type="button"
        disabled={disabled}
        aria-expanded={isExpanded}
        aria-label={`${isExpanded ? 'Collapse' : 'Edit'} split item ${idx + 1}: ${primary}`}
        onClick={() => setExpandedKey(isExpanded ? null : item.key)}
        className="flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition-colors duration-150 [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
      >
        {content}
      </Button>
    );
  };

  if (readOnly) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
            Split items ({items.length})
          </span>
        </div>
        <div
          className="overflow-hidden rounded-2xl border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
        >
          {items.map((item, idx) => {
            const cents = parseDraftSignedCents(item.amount, direction) ?? 0;
            const { primary, secondary } = formatSubtransactionLabel(
              {
                payeeName: item.payeeName || null,
                categoryName: item.category ? catNameMap.get(item.category) ?? null : null,
                notes: item.notes || null,
              },
              parentPayeeName,
            );
            return (
              <div
                key={item.key}
                className={`flex items-baseline justify-between gap-3 px-3.5 py-3 ${idx > 0 ? 'border-t' : ''}`}
                style={idx > 0 ? { borderColor: 'var(--border-subtle)' } : undefined}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-body font-medium" style={{ color: 'var(--text-primary)' }}>
                    {primary}
                  </span>
                  {secondary && (
                    <span className="text-caption leading-snug" style={{ color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                      {secondary}
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-body font-semibold tabular-nums">
                  {formatSignedMoney(cents / 100, baseCurrency)}
                </span>
              </div>
            );
          })}
        </div>
        {readOnlyNote && (
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
            {readOnlyNote}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
          Split items ({items.length})
        </span>
        <span
          className="inline-flex items-center gap-1 text-caption font-medium tabular-nums"
          style={{
            color: stats.hasInvalidAmount
              ? 'var(--negative)'
              : stats.isBalanced
                ? 'var(--positive)'
                : remainingInDirection > 0
                  ? 'var(--warning)'
                  : 'var(--negative)',
          }}
        >
          {stats.hasInvalidAmount ? (
            'Check item amounts'
          ) : stats.isBalanced ? (
            <>
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
              Balanced
            </>
          ) : remainingInDirection > 0 ? (
            `${formatMoney(remainingInDirection / 100, baseCurrency)} left to assign`
          ) : (
            `${formatMoney(Math.abs(remainingInDirection) / 100, baseCurrency)} over total`
          )}
        </span>
      </div>

      <div
        className="flex flex-col overflow-hidden rounded-2xl border"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
      >
        {items.map((item, idx) => {
          const isExpanded = expandedKey === item.key;
          const itemCents = parseDraftSignedCents(item.amount, direction);
          const canFill = !disabled && !stats.hasInvalidAmount && stats.remainingCents !== 0 && (itemCents === 0 || idx === items.length - 1);
          const categoryOptions = [
            { value: '', label: 'Uncategorized' },
            ...(item.category && !categories.some((c) => c.id === item.category)
              ? [{ value: item.category, label: 'Current category' }]
              : []),
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ];
          const amountId = `${item.key}-amount`;
          const catId = `${item.key}-category`;
          const payeeId = `${item.key}-payee`;
          const noteId = `${item.key}-note`;

          return (
            <div
              key={item.key}
              className={`flex flex-col ${idx > 0 ? 'border-t' : ''}`}
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: isExpanded ? 'var(--bg-surface)' : undefined,
              }}
            >
              {renderSummaryRow(item, idx, true, isExpanded)}

              {isExpanded && (
                <div className="flex flex-col gap-3 border-t px-3.5 pb-3.5 pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className={`grid gap-2.5 ${showCategory ? 'grid-cols-[7.25rem_minmax(0,1fr)]' : 'grid-cols-1'}`}>
                    <div className="min-w-0">
                      <Label htmlFor={amountId} className="mb-1 block text-caption" style={{ color: 'var(--text-muted)' }}>
                        Amount ({baseCurrency})
                      </Label>
                      <Input
                        id={amountId}
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        aria-label={`Split item ${idx + 1} amount (${baseCurrency})`}
                        placeholder="0.00"
                        disabled={disabled}
                        value={item.amount}
                        onChange={(e) => updateItem(item.key, { amount: e.target.value })}
                        className={`${compact ? 'h-10' : 'h-11'} w-full tabular-nums`}
                      />
                    </div>
                    {showCategory && (
                      <div className="min-w-0">
                        <Label htmlFor={catId} className="mb-1 block text-caption" style={{ color: 'var(--text-muted)' }}>
                          Category
                        </Label>
                        <Select
                          id={catId}
                          aria-label={`Split item ${idx + 1} category`}
                          disabled={disabled}
                          value={item.category}
                          onValueChange={(value) => updateItem(item.key, { category: value })}
                          options={categoryOptions}
                        />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    <Label htmlFor={payeeId} className="mb-1 block text-caption" style={{ color: 'var(--text-muted)' }}>
                      Merchant / payee (optional)
                    </Label>
                    <Input
                      id={payeeId}
                      type="text"
                      aria-label={`Split item ${idx + 1} merchant or payee`}
                      placeholder={parentPayeeName ? `Same as ${parentPayeeName}` : 'Optional'}
                      maxLength={120}
                      disabled={disabled}
                      value={item.payeeName}
                      onChange={(e) => updateItem(item.key, { payeeName: e.target.value })}
                      className="h-10"
                    />
                  </div>

                  <div className="min-w-0">
                    <Label htmlFor={noteId} className="mb-1 block text-caption" style={{ color: 'var(--text-muted)' }}>
                      Note (optional)
                    </Label>
                    <Textarea
                      id={noteId}
                      rows={2}
                      aria-label={`Split item ${idx + 1} note`}
                      placeholder="Item details"
                      maxLength={500}
                      disabled={disabled}
                      value={item.notes}
                      onChange={(e) => updateItem(item.key, { notes: e.target.value })}
                      className="text-caption leading-snug"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {canFill && (
                        <Button
                          type="button"
                          onClick={() => fillRemaining(item.key)}
                          className="min-h-9 rounded-lg px-2 text-caption font-medium tabular-nums transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          {itemCents === 0 && remainingInDirection > 0
                            ? `Use remaining (${formatMoney(remainingInDirection / 100, baseCurrency)})`
                            : `Adjust to balance (${formatMoney(Math.abs(((itemCents ?? 0) + stats.remainingCents) / 100), baseCurrency)})`}
                        </Button>
                      )}
                      {items.length > 2 && (
                        <Button
                          type="button"
                          disabled={disabled}
                          onClick={() => removeItem(item.key)}
                          aria-label={`Remove split item ${idx + 1}`}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-caption font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--negative-soft)]"
                          style={{ color: 'var(--negative)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </Button>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setExpandedKey(null)}
                      className="min-h-9 rounded-xl px-3 text-caption font-medium"
                    >
                      Done
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || items.length >= 50}
            onClick={addItem}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-label"
          >
            <Plus className="h-4 w-4" />
            Add item
          </Button>
          {onMatchTotalToSum && !stats.hasInvalidAmount && !stats.isBalanced && sumInDirection > 0 && (
            <Button
              type="button"
              disabled={disabled}
              onClick={() => onMatchTotalToSum(sumInDirection)}
              className="min-h-10 rounded-xl px-2.5 text-caption font-medium tabular-nums transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--accent-text)' }}
            >
              Set total to {formatMoney(sumInDirection / 100, baseCurrency)}
            </Button>
          )}
        </div>

        {onRemoveSplit && (
          <Button
            type="button"
            disabled={disabled}
            onClick={onRemoveSplit}
            className="min-h-10 rounded-xl px-2.5 text-caption font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            Remove split
          </Button>
        )}
      </div>
    </div>
  );
}
