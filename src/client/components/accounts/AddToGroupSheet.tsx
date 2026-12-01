import React, { useState } from 'react';
import { apiFetch } from '../../lib/api';
import { useFinancialValues } from '../../lib/valueVisibility';
import { accountActualCents, type AccountGroup, type ManagedAccount } from '../../lib/accountsSummary';
import { Sheet } from '../Sheet';
import { Tile } from '../Tile';
import { Button } from '@client/components/ui/button';
import { Checkbox } from '@client/components/ui/checkbox';
import { Alert } from '@client/components/ui/alert';

interface AddToGroupSheetProps {
  group: AccountGroup;
  candidates: ManagedAccount[];
  groups: AccountGroup[];
  baseCurrency: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

const muted = { color: 'var(--text-muted)' };

/** Multi-select picker to move one or more accounts into a group in a single flow. */
export function AddToGroupSheet({ group, candidates, groups, baseCurrency, onClose, onSaved }: AddToGroupSheetProps) {
  const { formatMoney } = useFinancialValues();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groupNames = new Map(groups.map((g) => [g.id, g.name]));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || selected.size === 0) return;
    setBusy(true);
    setError(null);
    let moved = 0;
    try {
      for (const id of selected) {
        await apiFetch(`/api/accounts/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ accountGroupId: group.id }),
        });
        moved += 1;
      }
      await onSaved(`Moved ${moved} account${moved === 1 ? '' : 's'} to ${group.name}`);
      onClose();
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Could not move accounts';
      setError(moved > 0 ? `Moved ${moved} of ${selected.size} accounts before an error: ${reason}` : reason);
      if (moved > 0) await onSaved(`Moved ${moved} account${moved === 1 ? '' : 's'} to ${group.name}`);
    } finally {
      setBusy(false);
    }
  }

  const count = selected.size;
  const formId = `add-to-group-${group.id}`;

  return (
    <Sheet
      open
      dirty={count > 0}
      dismissible={!busy}
      onClose={onClose}
      title={`Add accounts to ${group.name}`}
      subtitle="Pick the accounts you want in this group"
      footer={
        <div className="flex flex-col gap-2.5">
          {error && <Alert as="p" variant="destructive">{error}</Alert>}
          <div className="flex gap-3">
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose} className="min-h-12 rounded-2xl px-5 text-body">
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant={count > 0 ? 'default' : 'secondary'}
              disabled={busy || count === 0}
              className="min-h-12 flex-1 rounded-2xl text-body disabled:opacity-50"
            >
              {busy ? 'Moving…' : count === 0 ? 'Select accounts' : `Move ${count} account${count === 1 ? '' : 's'}`}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex min-w-0 flex-col">
        {candidates.length === 0 ? (
          <p className="py-4 text-body" style={muted}>
            All open accounts are already in this group.
          </p>
        ) : (
          candidates.map((a, i) => {
            const checked = selected.has(a.id);
            const currentGroup = a.account_group_id ? groupNames.get(a.account_group_id) : null;
            const cents = accountActualCents(a);
            return (
              <div
                key={a.id}
                onClick={() => !busy && toggle(a.id)}
                className="flex cursor-pointer items-center gap-3 py-2.5 transition-colors hover:bg-[var(--bg-hover)]"
                style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)' }}
              >
                <Checkbox
                  checked={checked}
                  disabled={busy}
                  onCheckedChange={() => toggle(a.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Select ${a.name}`}
                />
                <Tile colorKey={a.name} label={a.name} size={34} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body">{a.name}</span>
                  <span className="truncate text-caption" style={muted}>
                    {a.offbudget ? 'Off budget' : 'On budget'}
                    {currentGroup ? ` · currently in ${currentGroup}` : ' · Ungrouped'}
                  </span>
                </div>
                <span className="shrink-0 text-body font-semibold tabular-nums">
                  {formatMoney(cents / 100, baseCurrency)}
                </span>
              </div>
            );
          })
        )}
      </form>
    </Sheet>
  );
}
