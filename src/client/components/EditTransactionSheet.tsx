import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Split } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualPayee, RecentTransaction, TransactionChanges } from '@shared/types';
import { hasReconciledSubtransaction, hasTransferSubtransaction, isSplitTransaction } from '@shared/splits';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { PayeeSelect } from '@client/components/ui/payee-select';
import { Segmented } from '@client/components/ui/segmented';
import { Select } from '@client/components/ui/select';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Textarea } from '@client/components/ui/textarea';
import { apiFetch } from '../lib/api';
import { Sheet } from './Sheet';
import {
  SplitEditor,
  createInitialSplitDrafts,
  draftsFromTransaction,
  draftsToSplitInputs,
  splitAllocationStats,
  splitDraftSignature,
  type SplitDraftItem,
} from './SplitEditor';
import { canDeleteTransaction, deleteTransaction } from '../lib/transactions';

export interface EditTransactionSheetProps {
  transaction: RecentTransaction;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  baseCurrency: string;
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
  onLinkPayee?: () => void;
}

interface EditTransactionFormProps {
  transaction: RecentTransaction;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  baseCurrency: string;
  onSaved: () => void;
  onDeleted?: () => void;
  onLinkPayee?: () => void;
  onStateChange?: (state: { busy: boolean; dirty: boolean }) => void;
  compact?: boolean;
}

function EditTransactionForm({
  transaction,
  accounts,
  categories,
  payees,
  baseCurrency,
  onSaved,
  onDeleted,
  onLinkPayee,
  onStateChange,
  compact = false,
}: EditTransactionFormProps) {
  const initialPayee = transaction.payee || transaction.isTransfer ? transaction.payeeName : '';
  const initialCategory = transaction.category ?? '';
  const initialNotes = transaction.notes ?? '';
  const initialCleared = Boolean(transaction.cleared);
  const initialDirection: 'out' | 'in' = transaction.amount < 0 ? 'out' : 'in';
  const initialSplit = isSplitTransaction(transaction);
  const initialSplitDrafts = useMemo(
    () => (initialSplit ? draftsFromTransaction(transaction) : []),
    [initialSplit, transaction],
  );
  const initialSplitSig = useMemo(
    () => (initialSplit ? splitDraftSignature(initialSplitDrafts, initialDirection) : ''),
    [initialDirection, initialSplit, initialSplitDrafts],
  );

  const [amount, setAmount] = useState((Math.abs(transaction.amount) / 100).toFixed(2));
  const [direction, setDirection] = useState<'out' | 'in'>(initialDirection);
  const [date, setDate] = useState(transaction.date);
  const [payeeName, setPayeeName] = useState(initialPayee);
  const [category, setCategory] = useState(initialCategory);
  const [notes, setNotes] = useState(initialNotes);
  const [cleared, setCleared] = useState(initialCleared);
  const [splitMode, setSplitMode] = useState(initialSplit);
  const [splitItems, setSplitItems] = useState<SplitDraftItem[]>(initialSplitDrafts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const splitLocked = Boolean(
    transaction.reconciled ||
      hasReconciledSubtransaction(transaction) ||
      transaction.isTransfer ||
      hasTransferSubtransaction(transaction),
  );
  const lockAmountAndSplit = initialSplit && splitLocked;
  const account = accounts.find((a) => a.id === transaction.account);
  const counterpart = accounts.find((a) => a.id === transaction.transferAccountId);
  const onBudget = account?.offbudget === false;
  const canEditCategory = !splitMode && onBudget && (!transaction.isTransfer || counterpart?.offbudget === true);
  const canSplit = !splitLocked && !transaction.is_child;

  const magnitude = amount.trim() ? Math.round(Number(amount) * 100) : NaN;
  const amountCents = direction === 'out' ? -magnitude : magnitude;
  const currentSplitSig = splitMode ? splitDraftSignature(splitItems, direction) : '';
  const splitChanged = !lockAmountAndSplit && (splitMode !== initialSplit || (splitMode && currentSplitSig !== initialSplitSig));
  const splitStats = splitMode && Number.isSafeInteger(amountCents)
    ? splitAllocationStats(splitItems, amountCents, direction)
    : null;
  const splitInputs = splitMode && splitChanged ? draftsToSplitInputs(splitItems, direction) : null;

  const changes: TransactionChanges = {
    ...(!lockAmountAndSplit && amountCents !== transaction.amount ? { amount: amountCents } : {}),
    ...(date !== transaction.date ? { date } : {}),
    ...(!transaction.isTransfer && payeeName.trim() !== initialPayee.trim() ? { payeeName: payeeName.trim() || null } : {}),
    ...(canEditCategory && (category !== initialCategory || (initialSplit && !splitMode)) ? { category: category || null } : {}),
    ...(notes !== initialNotes ? { notes: notes || null } : {}),
    ...(!transaction.reconciled && cleared !== initialCleared ? { cleared } : {}),
    ...(splitChanged
      ? splitMode
        ? splitInputs
          ? { subtransactions: splitInputs }
          : {}
        : { subtransactions: null }
      : {}),
  };
  const hasChanges = Object.keys(changes).length > 0 || splitChanged;

  useEffect(() => {
    onStateChange?.({ busy, dirty: hasChanges });
  }, [busy, hasChanges, onStateChange]);

  function startSplit() {
    setSplitItems(createInitialSplitDrafts({ category: onBudget ? category : '', notes }));
    setSplitMode(true);
    setError(null);
  }

  function removeSplit() {
    const firstCat = splitItems.find((item) => item.category)?.category ?? '';
    if (onBudget && firstCat && !category) setCategory(firstCat);
    setSplitMode(false);
    setError(null);
  }

  async function remove() {
    if (busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await deleteTransaction(transaction);
      onDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete transaction');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  const [amountInvalid, setAmountInvalid] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !hasChanges) return;
    if (!Number.isSafeInteger(amountCents) || magnitude < 0) {
      setAmountInvalid(true);
      setError('Enter a valid amount.');
      return;
    }
    if (splitMode && !lockAmountAndSplit) {
      if (!splitStats || splitStats.hasInvalidAmount) {
        setError('Enter a valid amount for every split item.');
        return;
      }
      if (!splitStats.isBalanced) {
        setError('Split items must add up to the transaction total.');
        return;
      }
      if (!splitInputs || splitInputs.length < 2) {
        setError('A split transaction needs at least 2 items.');
        return;
      }
    }

    setAmountInvalid(false);
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/transactions/${encodeURIComponent(transaction.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountId: transaction.account, originalDate: transaction.date, changes }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save transaction');
    } finally {
      setBusy(false);
    }
  }

  const fieldGap = compact ? 'space-y-3.5' : 'space-y-4';

  return (
    <form noValidate onSubmit={save} className="min-w-0">
      <fieldset disabled={busy} className={`min-w-0 ${fieldGap}`}>
        <div>
          <Label id="edit-tx-payee-label" htmlFor="edit-tx-payee" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
            Payee
          </Label>
          {transaction.isTransfer ? (
            <Input
              id="edit-tx-payee"
              value={payeeName}
              readOnly
              placeholder="No payee"
              maxLength={120}
            />
          ) : (
            <PayeeSelect
              id="edit-tx-payee"
              disabled={busy}
              aria-labelledby="edit-tx-payee-label"
              value={payeeName}
              onValueChange={setPayeeName}
              payees={payees}
              placeholder="No payee"
              emptyLabel="No payee"
            />
          )}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <div className="min-w-0">
            <Label htmlFor="edit-tx-amount" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Amount ({baseCurrency})
            </Label>
            <Input
              id="edit-tx-amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              required
              readOnly={lockAmountAndSplit}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                if (amountInvalid) setAmountInvalid(false);
              }}
              aria-invalid={amountInvalid || undefined}
              aria-describedby={amountInvalid && error ? 'edit-tx-error' : undefined}
              className="h-12 tabular-nums"
            />
          </div>
          <div className="min-w-0">
            <span id="edit-tx-direction" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Direction
            </span>
            <Segmented
              ariaLabel="Direction"
              value={direction}
              disabled={lockAmountAndSplit}
              onChange={(next) => { if (!lockAmountAndSplit) setDirection(next as 'out' | 'in'); }}
              options={[
                { value: 'out', label: 'Out' },
                { value: 'in', label: 'In' },
              ]}
            />
          </div>
        </div>
        <div>
          <Label htmlFor="edit-tx-date" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
            Date
          </Label>
          <DatePicker id="edit-tx-date" value={date} onValueChange={setDate} align="start" />
        </div>
        {splitMode ? (
          <SplitEditor
            items={splitItems}
            onChange={(next) => {
              setSplitItems(next);
              setError(null);
            }}
            totalCents={Number.isSafeInteger(amountCents) ? amountCents : 0}
            direction={direction}
            categories={categories}
            showCategory={onBudget}
            baseCurrency={baseCurrency}
            parentPayeeName={payeeName}
            disabled={busy}
            readOnly={lockAmountAndSplit}
            readOnlyNote={
              transaction.reconciled || hasReconciledSubtransaction(transaction)
                ? 'Reconciled split transactions can only be changed in Actual.'
                : 'Splits containing transfers can only be changed in Actual.'
            }
            onRemoveSplit={!lockAmountAndSplit ? removeSplit : undefined}
            onMatchTotalToSum={!lockAmountAndSplit ? (sumMag) => setAmount((sumMag / 100).toFixed(2)) : undefined}
            compact={compact}
          />
        ) : (
          <>
            {canEditCategory && (
              <div>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <Label htmlFor="edit-tx-category" className="block text-label" style={{ color: 'var(--text-secondary)' }}>
                    Category
                  </Label>
                  {canSplit && (
                    <Button
                      type="button"
                      onClick={startSplit}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-caption font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      <Split className="h-3.5 w-3.5" />
                      Split transaction
                    </Button>
                  )}
                </div>
                <Select
                  id="edit-tx-category"
                  aria-label="Category"
                  value={category}
                  onValueChange={setCategory}
                  options={[
                    { value: '', label: 'Uncategorized' },
                    ...(initialCategory && !categories.some((c) => c.id === initialCategory)
                      ? [{ value: initialCategory, label: transaction.categoryName || 'Current category' }]
                      : []),
                    ...categories.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
              </div>
            )}
            {!canEditCategory && canSplit && (
              <div className="flex justify-start">
                <Button
                  type="button"
                  onClick={startSplit}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl px-2.5 text-label transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--accent-text)' }}
                >
                  <Split className="h-4 w-4" />
                  Split transaction
                </Button>
              </div>
            )}
          </>
        )}
        <div>
          <Label htmlFor="edit-tx-notes" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
            Notes
          </Label>
          <Textarea id="edit-tx-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </div>
        <div className="flex items-center justify-between">
          <Label htmlFor="edit-tx-cleared" className="text-body">
            {transaction.reconciled ? 'Reconciled' : 'Cleared'}
          </Label>
          <Switch
            id="edit-tx-cleared"
            type="button"
            checked={cleared}
            onCheckedChange={setCleared}
            disabled={Boolean(transaction.reconciled) || busy}
            className="flex min-h-11 items-center"
          >
            <SwitchThumb />
          </Switch>
        </div>
        {error && <Alert id="edit-tx-error" variant="destructive">{error}</Alert>}
        <Button type="submit" variant="default" disabled={!hasChanges || busy} className={`${compact ? 'h-11 rounded-xl' : 'h-12 rounded-2xl'} w-full text-body`}>
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
        {onLinkPayee && (
          <Button
            type="button"
            onClick={onLinkPayee}
            disabled={hasChanges || busy}
            className="min-h-10 w-full text-label disabled:opacity-50"
            style={{ color: 'var(--accent-text)' }}
          >
            Link payee for imports
          </Button>
        )}
        {onDeleted && canDeleteTransaction(transaction) && (
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <Button
                type="button"
                variant={confirmDelete ? 'destructive' : 'destructive-soft'}
                onClick={() => void remove()}
                disabled={busy}
                className={`${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} flex-1 px-3 text-label`}
              >
                {confirmDelete ? 'Confirm delete' : transaction.isTransfer ? 'Delete transfer' : 'Delete transaction'}
              </Button>
              {confirmDelete && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setConfirmDelete(false)}
                  className={`${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} px-3 text-label`}
                >
                  Cancel
                </Button>
              )}
            </div>
            {confirmDelete && transaction.isTransfer && (
              <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                Removes both sides of this transfer.
              </p>
            )}
            {confirmDelete && !transaction.isTransfer && initialSplit && (
              <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                Removes this transaction and all {transaction.subtransactions?.length ?? 0} split items.
              </p>
            )}
          </div>
        )}
      </fieldset>
    </form>
  );
}

export function EditTransactionSheet(props: EditTransactionSheetProps) {
  const [formState, setFormState] = useState({ busy: false, dirty: false });

  return (
    <Sheet
      open
      financialForm
      dirty={formState.dirty}
      dismissible={!formState.busy}
      onClose={() => {
        if (!formState.busy) props.onClose();
      }}
      title="Edit transaction"
      subtitle={props.transaction.accountName}
    >
      <EditTransactionForm
        transaction={props.transaction}
        accounts={props.accounts}
        categories={props.categories}
        payees={props.payees}
        baseCurrency={props.baseCurrency}
        onSaved={props.onSaved}
        onDeleted={props.onDeleted}
        onLinkPayee={props.onLinkPayee}
        onStateChange={setFormState}
      />
    </Sheet>
  );
}

/** Inline desktop right-rail inspector for editing a selected transaction without a modal backdrop. */
export function EditTransactionPanel(props: EditTransactionSheetProps) {
  const [formState, setFormState] = useState({ busy: false, dirty: false });

  return (
    <Sheet
      inline
      open
      financialForm
      dirty={formState.dirty}
      dismissible={!formState.busy}
      onClose={() => {
        if (!formState.busy) props.onClose();
      }}
      title="Edit transaction"
      subtitle={props.transaction.accountName}
    >
      <EditTransactionForm
        transaction={props.transaction}
        accounts={props.accounts}
        categories={props.categories}
        payees={props.payees}
        baseCurrency={props.baseCurrency}
        onSaved={props.onSaved}
        onDeleted={props.onDeleted}
        onLinkPayee={props.onLinkPayee}
        onStateChange={setFormState}
        compact
      />
    </Sheet>
  );
}
