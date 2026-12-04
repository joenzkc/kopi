import React, { type RefObject } from 'react';
import { CheckCircle2, Play, Trash2, X } from 'lucide-react';
import type { ActualAccount, ActualPayee, EnrichedSchedule } from '@shared/types';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { Select } from '@client/components/ui/select';
import { Switch, SwitchThumb } from '@client/components/ui/switch';

export type BillPreset = 'monthly' | 'biweekly' | 'weekly' | 'yearly' | 'once';

export interface BillFieldErrors {
  name?: string;
  amount?: string;
  date?: string;
  account?: string;
}

export interface BillEditorFormProps {
  editing: EnrichedSchedule | null;
  accounts: ActualAccount[];
  payees: ActualPayee[];
  baseCurrency: string;
  direction: 'expense' | 'income';
  onDirectionChange: (v: 'expense' | 'income') => void;
  name: string;
  onNameChange: (v: string) => void;
  amount: string;
  onAmountChange: (v: string) => void;
  startDate: string;
  onStartDateChange: (v: string) => void;
  preset: BillPreset;
  onPresetChange: (v: BillPreset) => void;
  accountId: string;
  onAccountIdChange: (v: string) => void;
  payeeName: string;
  onPayeeNameChange: (v: string) => void;
  postsTransaction: boolean;
  onPostsTransactionChange: (v: boolean) => void;
  skipWeekend: boolean;
  onSkipWeekendChange: (v: boolean) => void;
  saving: boolean;
  fieldErrors: BillFieldErrors;
  accountFieldRef: RefObject<HTMLDivElement | null>;
  onSubmit: (e: React.FormEvent) => void;
  onPostNow?: () => void;
  onDelete?: () => void;
  compact?: boolean;
}

const PRESETS: ReadonlyArray<readonly [BillPreset, string]> = [
  ['monthly', 'Monthly'],
  ['biweekly', '2 weeks'],
  ['weekly', 'Weekly'],
  ['yearly', 'Yearly'],
  ['once', 'Once'],
];

export function BillEditorForm({
  editing,
  accounts,
  payees,
  baseCurrency,
  direction,
  onDirectionChange,
  name,
  onNameChange,
  amount,
  onAmountChange,
  startDate,
  onStartDateChange,
  preset,
  onPresetChange,
  accountId,
  onAccountIdChange,
  payeeName,
  onPayeeNameChange,
  postsTransaction,
  onPostsTransactionChange,
  skipWeekend,
  onSkipWeekendChange,
  saving,
  fieldErrors,
  accountFieldRef,
  onSubmit,
  onPostNow,
  onDelete,
  compact = false,
}: BillEditorFormProps) {
  const canPost = Boolean(editing && !editing.completed && editing.status !== 'paid' && onPostNow);

  return (
    <form noValidate onSubmit={onSubmit} className={`min-w-0 ${compact ? 'space-y-3.5' : 'space-y-4'}`}>
      <fieldset disabled={saving} className={`min-w-0 ${compact ? 'space-y-3.5' : 'space-y-4'}`}>
        <RadioGroup
          aria-label="Bill type"
          value={direction}
          onValueChange={(value) => onDirectionChange(value as 'expense' | 'income')}
          className="grid grid-cols-2 gap-2"
        >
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
          <Label htmlFor="bill-name" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
            Bill name
          </Label>
            <Input
              id="bill-name"
              aria-invalid={Boolean(fieldErrors.name) || undefined}
              aria-describedby={fieldErrors.name ? 'bill-name-error' : undefined}
              required
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Rent, Spotify, Salary…"
            />
            {fieldErrors.name && (
              <p id="bill-name-error" role="alert" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div className={compact ? 'grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] gap-3' : 'grid grid-cols-2 gap-3'}>
            <div className="min-w-0">
              <Label htmlFor="bill-amount" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                Amount ({baseCurrency})
              </Label>
              <Input
                id="bill-amount"
                aria-invalid={Boolean(fieldErrors.amount) || undefined}
                aria-describedby={fieldErrors.amount ? 'bill-amount-error' : undefined}
                required
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => onAmountChange(e.target.value)}
                placeholder="0.00"
              />
              {fieldErrors.amount && (
                <p id="bill-amount-error" role="alert" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>
                  {fieldErrors.amount}
                </p>
              )}
            </div>
            <div className="min-w-0">
              <Label htmlFor="bill-date" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                Start / next date
              </Label>
              <DatePicker
                id="bill-date"
                aria-label="Start or next date"
                aria-invalid={Boolean(fieldErrors.date) || undefined}
                aria-describedby={fieldErrors.date ? 'bill-date-error' : undefined}
                disabled={saving}
                value={startDate}
                onValueChange={onStartDateChange}
                align="end"
              />
              {fieldErrors.date && (
                <p id="bill-date-error" role="alert" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>
                  {fieldErrors.date}
                </p>
              )}
            </div>
          </div>

        <fieldset className="min-w-0">
          <legend className="mb-1.5 block text-label" style={{ color: 'var(--text-secondary)' }}>
            Frequency
          </legend>
          <RadioGroup
            aria-label="Frequency"
            value={preset}
            onValueChange={(value) => onPresetChange(value as BillPreset)}
            className={compact ? 'grid grid-cols-3 gap-1.5' : 'grid grid-cols-3 gap-1.5 sm:grid-cols-5'}
          >
            {PRESETS.map(([p, label]) => {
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

        <div className={compact ? 'space-y-3' : 'grid grid-cols-2 gap-3'}>
          <div ref={accountFieldRef} className="min-w-0">
            <Label id="bill-account-label" htmlFor="schedule-account" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Account
            </Label>
            <Select
              id="schedule-account"
              required
              disabled={saving}
              aria-labelledby="bill-account-label"
              aria-invalid={Boolean(fieldErrors.account) || undefined}
              aria-describedby={fieldErrors.account ? 'bill-account-error' : undefined}
              value={accountId || null}
              onValueChange={onAccountIdChange}
              placeholder="Select account…"
              options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            />
            {fieldErrors.account && (
              <p id="bill-account-error" role="alert" className="mt-1 text-caption" style={{ color: 'var(--negative)' }}>
                {fieldErrors.account}
              </p>
            )}
          </div>
          <div className="min-w-0">
            <Label htmlFor="bill-payee" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Payee
            </Label>
            <Input
              id="bill-payee"
              list="bill-payees-list"
              value={payeeName}
              onChange={(e) => onPayeeNameChange(e.target.value)}
              placeholder="Type or pick payee"
            />
            <datalist id="bill-payees-list">
              {payees.map((p) => (
                <option key={p.id} value={p.name} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="flex flex-col border-t pt-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <Label htmlFor="bill-auto-post" className="flex cursor-pointer items-center justify-between gap-3 py-1 text-label" style={{ color: 'var(--text-primary)' }}>
            <span>Auto-post transaction when due</span>
            <Switch id="bill-auto-post" checked={postsTransaction} onCheckedChange={onPostsTransactionChange} className="flex min-h-11 shrink-0 items-center">
              <SwitchThumb />
            </Switch>
          </Label>
          {preset !== 'once' && (
            <Label
              htmlFor="bill-weekend"
              className="flex cursor-pointer items-center justify-between gap-3 border-t py-1 text-label"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <span>Move weekend due dates to Friday</span>
              <Switch id="bill-weekend" checked={skipWeekend} onCheckedChange={onSkipWeekendChange} className="flex min-h-11 shrink-0 items-center">
                <SwitchThumb />
              </Switch>
            </Label>
          )}
        </div>

        <Button
          type="submit"
          disabled={saving}
          variant="default"
          className={`flex w-full items-center justify-center gap-2 ${compact ? 'h-11 rounded-xl' : 'h-12 rounded-2xl'} text-body disabled:opacity-50`}
        >
          <CheckCircle2 className="h-4 w-4" />
          {saving ? 'Saving…' : editing ? 'Update bill' : 'Create bill'}
        </Button>

        {(canPost || (editing && onDelete)) && (
          <div className="flex items-center gap-2 pt-0.5">
            {canPost && (
              <Button
                type="button"
                variant="secondary"
                onClick={onPostNow}
                className={`flex flex-1 items-center justify-center gap-1.5 ${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} px-3 text-label`}
              >
                <Play className="h-3.5 w-3.5" style={{ color: 'var(--accent-text)' }} />
                Post now
              </Button>
            )}
            {editing && onDelete && (
              <Button
                type="button"
                onClick={onDelete}
                className={`flex flex-1 items-center justify-center gap-1.5 ${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} px-3 text-label font-semibold`}
                style={{ color: 'var(--negative)', backgroundColor: 'var(--negative-soft)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete bill
              </Button>
            )}
          </div>
        )}
      </fieldset>
    </form>
  );
}

interface BillEditorPanelProps extends BillEditorFormProps {
  onClose: () => void;
}

/** Inline desktop right-rail panel for creating or editing a bill without a modal backdrop. */
export function BillEditorPanel({ onClose, ...formProps }: BillEditorPanelProps) {
  return (
    <Card as="section" variant="flat" aria-label={formProps.editing ? 'Edit bill' : 'New bill'} className="flex flex-col gap-4 rounded-3xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-heading">{formProps.editing ? 'Edit bill' : 'New bill'}</h2>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
            Saved directly to Actual Budget
          </p>
        </div>
        <Button
          type="button"
          onClick={onClose}
          aria-label="Close bill editor"
          className="press -mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <BillEditorForm {...formProps} compact />
    </Card>
  );
}
