import { useFinancialValues } from '../lib/valueVisibility';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import {
  CalendarClock,
  CheckCircle2,
  Edit3,
  Play,
  Plus,
  Repeat,
  Trash2,
  Zap,
} from 'lucide-react';
import type { ActualAccount, ActualPayee, EnrichedSchedule, RecurConfig } from '@shared/types';
import { apiFetch, formatDueBadge } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { friendlyDate, localISODate } from '../lib/recent';
import { Sheet } from '../components/Sheet';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Badge } from '@client/components/ui/badge';
import { Card } from '@client/components/ui/card';
import { Skeleton } from '@client/components/ui/skeleton';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import type { ToastAction } from '@client/components/ui/toast';

interface SchedulesPageProps {
  accounts: ActualAccount[];
  payees: ActualPayee[];
  baseCurrency: string;
  onToast: (msg: string, tone?: 'success' | 'error', privateMessage?: string, action?: ToastAction) => void;
  refreshTrigger: number;
  dataVersion: number;
  /** Open this bill's edit sheet once schedules have loaded (Home's Coming up). `nonce` makes repeat taps count. */
  openRequest?: { id: string; nonce: number } | null;
}

interface SchedulesRes {
  schedules: EnrichedSchedule[];
  summary: {
    activeCount: number;
    dueSoonCount: number;
    monthlyOutflowCents: number;
    monthlyInflowCents: number;
    monthlyNetCents: number;
  };
}

type Preset = 'monthly' | 'biweekly' | 'weekly' | 'yearly' | 'once';

export function SchedulesPage({ accounts, payees, baseCurrency, onToast, openRequest, refreshTrigger, dataVersion }: SchedulesPageProps) {
  const { formatMoney, formatSignedMoney } = useFinancialValues();
  // After a cold start, open on what was shown last time; load() replaces it moments later.
  const [data, setData] = useState<SchedulesRes | null>(() => peekLaunchCache<SchedulesRes>('/api/schedules')?.data ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hiddenBills, setHiddenBills] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteCandidate, setDeleteCandidate] = useState<EnrichedSchedule | null>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<'upcoming' | 'all' | 'completed'>('upcoming');

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<EnrichedSchedule | null>(null);
  const [name, setName] = useState('');
  const [direction, setDirection] = useState<'expense' | 'income'>('expense');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [preset, setPreset] = useState<Preset>('monthly');
  const [startDate, setStartDate] = useState(localISODate);
  const [postsTransaction, setPostsTransaction] = useState(true);
  const [skipWeekend, setSkipWeekend] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'name' | 'amount' | 'date' | 'account', string>>>({});
  const [initialForm, setInitialForm] = useState('');
  const formState = JSON.stringify([name, direction, amount, accountId, payeeName, preset, startDate, postsTransaction, skipWeekend]);
  const accountField = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<SchedulesRes>('/api/schedules');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bills');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshTrigger, dataVersion]);

  const handledRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || !data || handledRequest.current === openRequest.nonce) return;
    handledRequest.current = openRequest.nonce;
    const s = data.schedules.find((x) => x.id === openRequest.id);
    if (s) openEdit(s);
    // openEdit only sets form state, so it isn't a dependency.
  }, [openRequest, data]);

  function populateForm(s: EnrichedSchedule | null) {
    const nextName = s?.name || '';
    const nextDirection = s && s.amountCents >= 0 ? 'income' : 'expense';
    const nextAmount = s ? (Math.abs(s.amountCents) / 100).toFixed(2) : '';
    const nextAccount = s ? s.account || '' : accounts.find((a) => !a.offbudget)?.id || accounts[0]?.id || '';
    const nextPayee = s?.payeeName || '';
    let nextPreset: Preset = 'monthly';
    let nextDate = localISODate();
    let nextSkipWeekend = false;
    if (typeof s?.date === 'string') {
      nextPreset = 'once';
      nextDate = s.date;
    } else if (s?.date) {
      if (s.date.frequency === 'weekly') nextPreset = s.date.interval === 2 ? 'biweekly' : 'weekly';
      else if (s.date.frequency === 'yearly') nextPreset = 'yearly';
      nextDate = s.date.start || s.next_date || nextDate;
      nextSkipWeekend = Boolean(s.date.skipWeekend);
    }
    const nextPosts = s ? Boolean(s.posts_transaction) : true;
    setEditing(s);
    setName(nextName);
    setDirection(nextDirection);
    setAmount(nextAmount);
    setAccountId(nextAccount);
    setPayeeName(nextPayee);
    setPreset(nextPreset);
    setStartDate(nextDate);
    setPostsTransaction(nextPosts);
    setSkipWeekend(nextSkipWeekend);
    setFieldErrors({});
    setInitialForm(JSON.stringify([nextName, nextDirection, nextAmount, nextAccount, nextPayee, nextPreset, nextDate, nextPosts, nextSkipWeekend]));
    setSheetOpen(true);
  }

  function openCreate() { populateForm(null); }
  function openEdit(s: EnrichedSchedule) { populateForm(s); }

  function buildDatePayload(): string | RecurConfig {
    if (preset === 'once') return startDate;
    return {
      frequency: preset === 'biweekly' ? 'weekly' : preset,
      interval: preset === 'biweekly' ? 2 : 1,
      start: startDate,
      endMode: 'never',
      ...(skipWeekend ? { skipWeekend: true, weekendSolveMode: 'before' as const } : {}),
    };
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const amtNum = Number(amount);
    const amountInput = document.getElementById('bill-amount') as HTMLInputElement | null;
    const errors: typeof fieldErrors = {};
    if (!name.trim()) errors.name = 'Enter a bill name';
    if (!Number.isFinite(amtNum) || amtNum < 0.01 || amountInput?.validity.stepMismatch) {
      errors.amount = 'Enter an amount of at least 0.01 with up to two decimal places';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) errors.date = 'Choose a valid date';
    if (!accountId) errors.account = 'Select an account';
    setFieldErrors(errors);
    const firstError = (['name', 'amount', 'date', 'account'] as const).find((field) => errors[field]);
    if (firstError) {
      requestAnimationFrame(() => {
        if (firstError === 'account') accountField.current?.querySelector('button')?.focus();
        else document.getElementById(`bill-${firstError}`)?.focus();
      });
      return;
    }

    setSaving(true);
    try {
      const signedAmount = direction === 'expense' ? -Math.abs(amtNum) : Math.abs(amtNum);
      const matchedPayee = payees.find((p) => p.name.toLowerCase() === payeeName.trim().toLowerCase());
      const payload = {
        name: name.trim() || payeeName.trim() || 'Bill',
        account: accountId,
        payee: matchedPayee ? matchedPayee.id : null,
        payeeName: !matchedPayee && payeeName.trim() ? payeeName.trim() : undefined,
        amount: signedAmount,
        amountOp: 'is' as const,
        posts_transaction: postsTransaction,
        date: buildDatePayload(),
      };

      if (editing) {
        await apiFetch(`/api/schedules/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onToast(`Updated "${payload.name}"`);
      } else {
        await apiFetch('/api/schedules', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast(`Created bill "${payload.name}"`);
      }
      setSheetOpen(false);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save bill', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handlePostNow(s: EnrichedSchedule) {
    if (!confirm(`Post "${s.name || s.payeeName}" (${formatSignedMoney(s.amountCents / 100, baseCurrency)}) into Actual now?`)) {
      return;
    }
    try {
      const result = await apiFetch<{ alreadyPosted?: boolean }>(`/api/schedules/${s.id}/post-now`, { method: 'POST' });
      onToast(result.alreadyPosted ? `"${s.name || s.payeeName}" is already paid` : `Posted "${s.name || s.payeeName}" to Actual`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to post transaction', 'error');
    }
  }

  function setBillHidden(id: string, hidden: boolean) {
    setHiddenBills((prev) => {
      const next = new Set(prev);
      if (hidden) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function handleDelete(s: EnrichedSchedule) {
    setBillHidden(s.id, true);
    onToast('Bill deleted', 'success', undefined, {
      label: 'Undo',
      onClick: () => setBillHidden(s.id, false),
      onLapse: () => void commitDelete(s),
    });
  }

  async function commitDelete(s: EnrichedSchedule) {
    try {
      await apiFetch(`/api/schedules/${s.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete bill', 'error');
    } finally {
      setBillHidden(s.id, false);
    }
  }

  const list = (data?.schedules || []).filter((s) => {
    if (hiddenBills.has(s.id)) return false;
    if (tab === 'completed') return Boolean(s.completed);
    if (tab === 'upcoming') return !s.completed && s.status !== 'paid' && (s.daysUntilNext === null || s.daysUntilNext <= 31);
    return !s.completed;
  });

  return (
    <div className="space-y-5">
      {/* Monthly Recurring Cashflow Card */}
      <Card as="section" className="rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-label" style={{ color: 'var(--text-muted)' }}>
              Est. monthly recurring outflow
            </div>
            <div className="mt-1 text-display tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {data ? formatMoney(data.summary.monthlyOutflowCents / 100, baseCurrency) : '—'}
            </div>
          </div>
          <Button
            type="button"
            onClick={openCreate}
            variant="default" className="flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-label"
          >
            <Plus className="h-4 w-4" />
            New bill
          </Button>
        </div>

        {data && (
          <div
            className="mt-4 grid grid-cols-3 gap-2.5 pt-3.5 tabular-nums"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            <div className="surface-subtle rounded-xl p-2.5">
              <div className="text-caption" style={{ color: 'var(--text-muted)' }}>Recurring income</div>
              <div className="mt-0.5 text-body font-semibold" style={{ color: 'var(--positive)' }}>
                {formatMoney(data.summary.monthlyInflowCents / 100, baseCurrency)}
              </div>
            </div>
            <div className="surface-subtle rounded-xl p-2.5">
              <div className="text-caption" style={{ color: 'var(--text-muted)' }}>Active bills</div>
              <div className="mt-0.5 text-body font-semibold" style={{ color: 'var(--text-primary)' }}>
                {data.summary.activeCount}
              </div>
            </div>
            <div className="surface-subtle rounded-xl p-2.5">
              <div className="text-caption" style={{ color: 'var(--text-muted)' }}>Due within 7 days</div>
              <div className="mt-0.5 text-body font-semibold" style={{ color: 'var(--warning)' }}>
                {data.summary.dueSoonCount}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Filter Tabs */}
      <RadioGroup aria-label="Bills filter" value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="flex flex-wrap gap-1.5">
        {(
          [
            ['upcoming', 'Next 30 days'],
            ['all', 'All active'],
            ['completed', 'Completed'],
          ] as const
        ).map(([k, label]) => {
          const active = tab === k;
          return (
            <RadioGroupItem
              key={k}
              type="button"
              value={k}
              className="rounded-full px-3.5 py-1.5 text-label transition"
              style={{
                backgroundColor: active ? 'var(--text-primary)' : 'var(--bg-surface)',
                color: active ? 'var(--bg-surface)' : 'var(--text-secondary)',
                border: `1px solid ${active ? 'var(--text-primary)' : 'var(--border-subtle)'}`,
              }}
            >
              {label}
            </RadioGroupItem>
          );
        })}
      </RadioGroup>

      {error && (
        <Card className="rounded-2xl p-6 text-center" role="alert">
          <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>{error}</p>
          <Button type="button" onClick={() => void load()} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">
            Retry
          </Button>
        </Card>
      )}
      {/* Schedules List */}
      {loading && !data ? (
        <div className="space-y-3">
          <Card asChild>
            <Skeleton className="h-24 rounded-2xl" />
          </Card>
          <Card asChild>
            <Skeleton className="h-24 rounded-2xl" />
          </Card>
        </div>
      ) : error && !data ? null : list.length === 0 ? (
        <Card className="rounded-2xl p-8 text-center">
          <CalendarClock className="mx-auto h-8 w-8" style={{ color: 'var(--text-muted)' }} />
          <p className="mt-3 text-body" style={{ color: 'var(--text-primary)' }}>
            No bills in this view
          </p>
          <p className="mt-1 text-caption" style={{ color: 'var(--text-muted)' }}>
            Create recurring bills, subscriptions, or salary payments in seconds.
          </p>
        </Card>
      ) : (
        <Card className="divider-list overflow-hidden rounded-2xl">
          {list.map((s) => {
            const due = s.status === 'paid' ? { text: 'Paid', tone: 'paid' } : formatDueBadge(s.daysUntilNext);
            const dueStyle =
              due.tone === 'paid'
                ? { backgroundColor: 'var(--positive-soft)', color: 'var(--positive)' }
                : due.tone === 'rose'
                  ? { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
                  : due.tone === 'amber'
                    ? { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }
                    : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' };

            return (
              <div key={s.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-body" style={{ color: 'var(--text-primary)' }}>
                        {s.name || s.payeeName || 'Untitled bill'}
                      </span>
                      {!s.completed && (
                        <Badge className="px-2 py-0.5 text-caption font-semibold" style={dueStyle}>
                          {due.text}
                        </Badge>
                      )}
                      {s.posts_transaction && (
                        <Badge
                          className="inline-flex items-center gap-0.5 px-2 py-0.5 text-caption"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                        >
                          <Zap className="h-2.5 w-2.5" />
                          Auto-post
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption" style={{ color: 'var(--text-muted)' }}>
                      <span className="inline-flex items-center gap-1">
                        <Repeat className="h-3 w-3" />
                        {s.recurrenceLabel}
                      </span>
                      {s.next_date && <span>{s.status === 'paid' ? 'Paid occurrence' : 'Next'}: {friendlyDate(s.next_date)}</span>}
                      {s.accountName && <span>· {s.accountName}</span>}
                    </div>
                  </div>

                  <div
                    className="shrink-0 text-right text-body font-semibold tabular-nums"
                    style={{ color: s.amountCents >= 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                  >
                    {formatSignedMoney(s.amountCents / 100, baseCurrency)}
                  </div>
                </div>

                <div
                  className="mt-3 flex items-center justify-between pt-2.5"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    {s.payeeName ? `Payee: ${s.payeeName}` : 'No payee'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {!s.completed && s.status !== 'paid' && (
                      <Button
                        type="button"
                        onClick={() => void handlePostNow(s)}
                        variant="secondary" className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-label"
                      >
                        <Play className="h-3 w-3" style={{ color: 'var(--accent-text)' }} />
                        Post now
                      </Button>
                    )}
                    <Button
                      type="button"
                      onClick={() => openEdit(s)}
                      className="rounded-lg p-1.5 hover:opacity-80"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label="Edit bill"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setDeleteCandidate(s)}
                      className="rounded-lg p-1.5 hover:opacity-80"
                      style={{ color: 'var(--negative)' }}
                      aria-label="Delete bill"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      <AlertDialog.Root open={deleteCandidate !== null} onOpenChange={(open) => { if (!open) setDeleteCandidate(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop forceRender className="sheet-discard-backdrop" />
          <AlertDialog.Viewport className="sheet-discard-viewport">
            <AlertDialog.Popup initialFocus={cancelDeleteRef} className="sheet-discard-popup">
              <AlertDialog.Title className="text-heading">Delete bill?</AlertDialog.Title>
              <AlertDialog.Description className="mt-2 text-body" style={{ color: 'var(--text-secondary)' }}>
                Remove “{deleteCandidate?.name || deleteCandidate?.payeeName || 'Untitled bill'}” and its schedule? Past transactions are kept.
              </AlertDialog.Description>
              <div className="mt-5 flex gap-3">
                <AlertDialog.Close render={<Button ref={cancelDeleteRef} type="button" variant="default" className="min-h-11 flex-1 rounded-xl px-3 text-label" />}>
                  Cancel
                </AlertDialog.Close>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 flex-1 rounded-xl px-3 text-label"
                  style={{ color: 'var(--negative)' }}
                  onClick={() => {
                    if (!deleteCandidate) return;
                    handleDelete(deleteCandidate);
                    setDeleteCandidate(null);
                  }}
                >
                  Delete bill
                </Button>
              </div>
            </AlertDialog.Popup>
          </AlertDialog.Viewport>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      {/* Create / Edit bill Sheet */}
      <Sheet
        financialForm
        open={sheetOpen}
        dirty={formState !== initialForm}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'Edit bill' : 'New bill'}
        subtitle="Saved directly to Actual Budget"
      >
        <form noValidate onSubmit={handleSave} className="space-y-4">
          <RadioGroup aria-label="Bill type" value={direction} onValueChange={(value) => setDirection(value as typeof direction)} className="grid grid-cols-2 gap-2">
            {(['expense', 'income'] as const).map((dir) => {
              const active = direction === dir;
              return (
                <RadioGroupItem
                  key={dir}
                  type="button"
                  value={dir}
                  className="rounded-xl py-2 text-label capitalize transition"
                  style={{
                    backgroundColor: active
                      ? dir === 'expense'
                        ? 'var(--negative-soft)'
                        : 'var(--positive-soft)'
                      : 'var(--bg-subtle)',
                    color: active
                      ? dir === 'expense'
                        ? 'var(--negative)'
                        : 'var(--positive)'
                      : 'var(--text-secondary)',
                  }}
                >
                  {dir}
                </RadioGroupItem>
              );
            })}
          </RadioGroup>

          <div>
            <Label htmlFor="bill-name" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>Bill name</Label>
            <Input id="bill-name" aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'bill-name-error' : undefined} required value={name} onChange={(e) => setName(e.target.value)} placeholder="Rent, Spotify, Salary…" />
            {fieldErrors.name && <p id="bill-name-error" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>{fieldErrors.name}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="bill-amount" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>Amount ({baseCurrency})</Label>
              <Input id="bill-amount" aria-invalid={Boolean(fieldErrors.amount)} aria-describedby={fieldErrors.amount ? 'bill-amount-error' : undefined} required type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
              {fieldErrors.amount && <p id="bill-amount-error" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>{fieldErrors.amount}</p>}
            </div>
            <div>
              <Label htmlFor="bill-date" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>Start / next date</Label>
              <Input id="bill-date" aria-invalid={Boolean(fieldErrors.date)} aria-describedby={fieldErrors.date ? 'bill-date-error' : undefined} required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              {fieldErrors.date && <p id="bill-date-error" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>{fieldErrors.date}</p>}
            </div>
          </div>

          <fieldset>
            <legend className="mb-1.5 block text-label" style={{ color: 'var(--text-secondary)' }}>Frequency</legend>
            <RadioGroup aria-label="Frequency" value={preset} onValueChange={(value) => setPreset(value as Preset)} className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {(
                [
                  ['monthly', 'Monthly'],
                  ['biweekly', '2 weeks'],
                  ['weekly', 'Weekly'],
                  ['yearly', 'Yearly'],
                  ['once', 'Once'],
                ] as const
              ).map(([p, label]) => {
                const active = preset === p;
                return (
                  <RadioGroupItem
                    key={p}
                    type="button"
                    value={p}
                    className="rounded-xl py-2 text-label transition"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                      border: `1px solid ${active ? 'var(--accent-border)' : 'transparent'}`,
                    }}
                  >
                    {label}
                  </RadioGroupItem>
                );
              })}
            </RadioGroup>
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <div ref={accountField} role="group" aria-labelledby="bill-account-label" aria-describedby={fieldErrors.account ? 'bill-account-error' : undefined}>
              <Label id="bill-account-label" htmlFor="schedule-account" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>Account</Label>
              <Select
                id="schedule-account"
                required
                value={accountId || null}
                onValueChange={setAccountId}
                placeholder="Select account…"
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
              />
              {fieldErrors.account && <p id="bill-account-error" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>{fieldErrors.account}</p>}
            </div>
            <div>
              <Label htmlFor="bill-payee" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>Payee</Label>
              <Input id="bill-payee" list="bill-payees-list" value={payeeName} onChange={(e) => setPayeeName(e.target.value)} placeholder="Type or pick payee" />
              <datalist id="bill-payees-list">
                {payees.map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="surface-subtle space-y-2.5 rounded-xl p-3.5">
            <Label htmlFor="bill-auto-post" className="flex cursor-pointer items-center justify-between gap-3 text-label" style={{ color: 'var(--text-primary)' }}>
              <span>Auto-post transaction when due</span>
              <Switch id="bill-auto-post" checked={postsTransaction} onCheckedChange={setPostsTransaction} className="flex min-h-11 shrink-0 items-center"><SwitchThumb /></Switch>
            </Label>
            {preset !== 'once' && (
              <Label htmlFor="bill-weekend" className="flex cursor-pointer items-center justify-between gap-3 text-label" style={{ color: 'var(--text-primary)' }}>
                <span>Move weekend due dates to Friday</span>
                <Switch id="bill-weekend" checked={skipWeekend} onCheckedChange={setSkipWeekend} className="flex min-h-11 shrink-0 items-center"><SwitchThumb /></Switch>
              </Label>
            )}
          </div>

          <Button type="submit" disabled={saving} variant="default" className="flex w-full items-center justify-center gap-2 rounded-xl py-3 text-body disabled:opacity-50">
            <CheckCircle2 className="h-4 w-4" />
            {saving ? 'Saving…' : editing ? 'Update bill' : 'Create bill'}
          </Button>
        </form>
      </Sheet>
    </div>
  );
}
