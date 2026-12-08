import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Undo2 } from 'lucide-react';
import type { EnrichedRsuGrant, EnrichedRsuTranche, RsuTrancheStatus } from '@shared/types';
import { apiFetch } from '../lib/api';
import { useFinancialValues } from '../lib/valueVisibility';
import { Sheet } from './Sheet';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { DeleteButton, Field, Segmented, SubmitButton } from './portfolio/parts';
import { formatShortDate, todayLocalIso } from './portfolio/format';

interface RsuTrancheSheetProps {
  open: boolean;
  onClose: () => void;
  grant: EnrichedRsuGrant | null;
  tranche: EnrichedRsuTranche | null; // null = adding new tranche to grant
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
  onTransfer?: (grant: EnrichedRsuGrant, tranche: EnrichedRsuTranche) => void;
  baseCurrency?: string;
}

type InvalidField = 'vestDate' | 'units' | 'withheldUnits' | 'vestedPrice';

type UpcomingUiStatus = 'scheduled' | 'forfeited';
type PastUiStatus = 'vested' | 'sold' | 'forfeited';

const UPCOMING_STATUS_OPTIONS: Array<{ value: UpcomingUiStatus; label: string; hint: string }> = [
  { value: 'scheduled', label: 'Scheduled', hint: 'Vests automatically on this date.' },
  { value: 'forfeited', label: 'Forfeited', hint: 'Cancelled, e.g. after leaving the company.' },
];

const PAST_STATUS_OPTIONS: Array<{ value: PastUiStatus; label: string; hint: string }> = [
  { value: 'vested', label: 'Held', hint: 'Vested and still held.' },
  { value: 'sold', label: 'Sold', hint: 'Vested and sold, so no longer held.' },
  { value: 'forfeited', label: 'Forfeited', hint: 'Cancelled before vesting.' },
];

export function RsuTrancheSheet({ open, onClose, grant, tranche, onSaved, onTransfer, baseCurrency = 'SGD' }: RsuTrancheSheetProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { formatMoney, formatPrice } = useFinancialValues();

  const [vestDate, setVestDate] = useState(todayLocalIso());
  const [units, setUnits] = useState('');
  const [status, setStatus] = useState<RsuTrancheStatus>('scheduled');
  const [withheldUnits, setWithheldUnits] = useState('0');
  const [showWithheld, setShowWithheld] = useState(false);
  const [vestedPrice, setVestedPrice] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<InvalidField, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [initialDraft, setInitialDraft] = useState('');

  const draft = JSON.stringify([vestDate, units, status, withheldUnits, vestedPrice, notes]);

  useEffect(() => {
    if (!open || !grant) return;
    setErrors({});
    setSaveError(null);
    if (tranche) {
      const withheld = tranche.withheld_units ?? 0;
      setVestDate(tranche.vest_date);
      setUnits(String(tranche.units));
      setStatus(tranche.status);
      setWithheldUnits(String(withheld));
      setShowWithheld(grant.tax_withhold_pct > 0 || withheld > 0);
      setVestedPrice(tranche.vested_price !== null ? String(tranche.vested_price) : '');
      setNotes(tranche.notes || '');
      setInitialDraft(JSON.stringify([
        tranche.vest_date, String(tranche.units), tranche.status, String(withheld),
        tranche.vested_price !== null ? String(tranche.vested_price) : '', tranche.notes || '',
      ]));
    } else {
      const today = todayLocalIso();
      setVestDate(today);
      setUnits('');
      setStatus('scheduled');
      setWithheldUnits('0');
      setShowWithheld(grant.tax_withhold_pct > 0);
      setVestedPrice('');
      setNotes('');
      setInitialDraft(JSON.stringify([today, '', 'scheduled', '0', '', '']));
    }
  }, [open, grant, tranche]);

  if (!grant) return null;

  const today = todayLocalIso();
  const isUpcoming = /^\d{4}-\d{2}-\d{2}$/.test(vestDate) && vestDate > today;
  const upcomingValue: UpcomingUiStatus = status === 'forfeited' ? 'forfeited' : 'scheduled';
  const pastValue: PastUiStatus = status === 'sold' ? 'sold' : status === 'forfeited' ? 'forfeited' : 'vested';

  function clearError(field: InvalidField) {
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setSaveError(null);
  }

  function focusField(field: InvalidField) {
    requestAnimationFrame(() => {
      const el = formRef.current?.elements.namedItem(field) as HTMLElement | null;
      el?.focus({ preventScroll: true });
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!grant || saving) return;

    const nextErrors: Partial<Record<InvalidField, string>> = {};
    const unitsNum = Number(units);
    const withheldNum = Number(withheldUnits || 0);
    const vestPriceNum = vestedPrice.trim() === '' ? null : Number(vestedPrice);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(vestDate)) nextErrors.vestDate = 'Enter a valid vest date.';
    if (!Number.isFinite(unitsNum) || unitsNum <= 0) nextErrors.units = 'Enter shares above 0.';
    if (!Number.isFinite(withheldNum) || withheldNum < 0 || (Number.isFinite(unitsNum) && withheldNum > unitsNum)) {
      nextErrors.withheldUnits = 'Withheld shares must be between 0 and total shares.';
    }
    if (vestPriceNum !== null && (!Number.isFinite(vestPriceNum) || vestPriceNum < 0)) {
      nextErrors.vestedPrice = 'Enter a valid vest price.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      const first = (Object.keys(nextErrors) as InvalidField[])[0];
      if (first) focusField(first);
      return;
    }

    const resolvedStatus: RsuTrancheStatus = isUpcoming
      ? upcomingValue
      : status === 'transferred'
        ? 'transferred'
        : status === 'scheduled'
          ? 'scheduled'
          : pastValue;

    setSaving(true);
    setSaveError(null);
    try {
      const payload = {
        vest_date: vestDate,
        units: unitsNum,
        status: resolvedStatus,
        withheld_units: withheldNum,
        vested_price: vestPriceNum,
        notes: notes.trim() || null,
      };
      if (tranche) {
        await apiFetch(`/api/portfolio/rsus/${grant.id}/tranches/${tranche.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        onSaved(`Updated ${grant.symbol} vest (${formatShortDate(vestDate)})`);
      } else {
        await apiFetch(`/api/portfolio/rsus/${grant.id}/tranches`, { method: 'POST', body: JSON.stringify(payload) });
        onSaved(`Added vest to ${grant.symbol}`);
      }
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save vest.');
    } finally {
      setSaving(false);
    }
  }

  /** One-tap "Mark sold" / "Mark held" for vested, sold, or transferred tranches. */
  async function toggleSold() {
    if (!grant || !tranche || saving) return;
    const next = tranche.effectiveStatus === 'sold' || tranche.effectiveStatus === 'transferred' ? 'vested' : 'sold';
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch(`/api/portfolio/rsus/${grant.id}/tranches/${tranche.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      onSaved(`Marked ${grant.symbol} ${formatShortDate(tranche.vest_date)} vest as ${next === 'sold' ? 'sold' : 'held'}`);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!grant || !tranche || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch(`/api/portfolio/rsus/${grant.id}/tranches/${tranche.id}`, { method: 'DELETE' });
      onSaved(`Removed ${grant.symbol} vest (${formatShortDate(tranche.vest_date)})`);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setSaving(false);
    }
  }

  const unitsNum = Number(units) || 0;
  const withheldNum = Number(withheldUnits) || 0;
  const netPreview = Math.max(0, unitsNum - withheldNum);
  const isVested = tranche?.effectiveStatus === 'vested';
  const isSold = tranche?.effectiveStatus === 'sold';
  const isTransferred = tranche?.effectiveStatus === 'transferred';
  const showQuickCard = Boolean(tranche && (isVested || isSold || isTransferred));

  const footer = (
    <div className="flex flex-col gap-2">
      {saveError && (
        <Alert as="p" variant="destructive">
          {saveError}
        </Alert>
      )}
      <SubmitButton form={formId} disabled={saving}>
        {saving ? 'Saving…' : tranche ? 'Save vest' : 'Add vest'}
      </SubmitButton>
    </div>
  );

  return (
    <Sheet
      financialForm
      open={open}
      dirty={draft !== initialDraft}
      dismissible={!saving}
      onClose={onClose}
      title={tranche ? `${grant.symbol} vest · ${formatShortDate(tranche.vest_date)}` : `Add vest · ${grant.symbol}`}
      subtitle={grant.grant_name || grant.name}
      footer={footer}
    >
      <form id={formId} ref={formRef} noValidate aria-busy={saving} onSubmit={handleSubmit}>
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 disabled:opacity-70">
          {showQuickCard && tranche && (
            <div className="flex flex-col gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body font-semibold tabular-nums">
                    {tranche.netValueBase !== null ? formatMoney(tranche.netValueBase, baseCurrency) : '—'}
                  </span>
                  <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    {isTransferred
                      ? 'Transferred to broker · tracked under Stocks'
                      : isSold
                        ? 'Sold, not counted as held'
                        : 'Vested and held'}
                  </span>
                </span>
                {(isSold || isTransferred) && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => void toggleSold()}
                    className="flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label disabled:opacity-50"
                  >
                    <Undo2 className="h-4 w-4" />
                    Mark held
                  </Button>
                )}
              </div>
              {isVested && (
                <div className="grid grid-cols-2 gap-2">
                  {onTransfer && (
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={() => onTransfer(grant, tranche)}
                      className="press flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-label disabled:opacity-50"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                    >
                      <ArrowRightLeft className="h-4 w-4 shrink-0" />
                      Transfer
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => void toggleSold()}
                    className={`flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-label disabled:opacity-50 ${onTransfer ? '' : 'col-span-2'}`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    Mark sold
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Core fields first: Date + Shares */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Vest date" htmlFor={`${formId}-date`}>
              <DatePicker
                id={`${formId}-date`}
                name="vestDate"
                aria-label="Vest date"
                disabled={saving}
                value={vestDate}
                onValueChange={(next) => {
                  setVestDate(next);
                  clearError('vestDate');
                }}
                align="start"
                aria-invalid={Boolean(errors.vestDate)}
              />
              {errors.vestDate && (
                <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {errors.vestDate}
                </p>
              )}
            </Field>
            <Field label={showWithheld ? 'Gross shares' : 'Shares'} htmlFor={`${formId}-units`}>
              <Input
                id={`${formId}-units`}
                name="units"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={units}
                onChange={(e) => {
                  setUnits(e.target.value);
                  clearError('units');
                }}
                placeholder="0"
                className="tabular-nums"
                aria-invalid={Boolean(errors.units)}
              />
              {errors.units && (
                <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {errors.units}
                </p>
              )}
            </Field>
          </div>

          {/* Contextual plain-language Status */}
          {isUpcoming ? (
            <Field label="Status" help={UPCOMING_STATUS_OPTIONS.find((o) => o.value === upcomingValue)?.hint}>
              <Segmented
                value={upcomingValue}
                onChange={(v) => setStatus(v)}
                options={UPCOMING_STATUS_OPTIONS}
                ariaLabel="Vest status"
              />
            </Field>
          ) : status === 'transferred' ? (
            <Field
              label="Status"
              help="Moved to your brokerage Stocks holding. Use Mark held above if you want to revert the status (adjust your Stocks holding separately)."
            >
              <div className="flex h-11 items-center rounded-2xl px-3.5 text-label" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent-text)' }}>
                Transferred to broker
              </div>
            </Field>
          ) : (
            <Field label="Status" help={PAST_STATUS_OPTIONS.find((o) => o.value === pastValue)?.hint}>
              <Segmented
                value={pastValue}
                onChange={(v) => setStatus(v)}
                options={PAST_STATUS_OPTIONS}
                ariaLabel="Vest status"
              />
            </Field>
          )}

          {/* Vest price + quick-fill from live quote */}
          <Field
            label={`Vest price (${grant.currency})`}
            htmlFor={`${formId}-price`}
            help="Cost basis and taxable value on the vest date."
            aside={
              grant.price !== null && !vestedPrice ? (
                <Button
                  type="button"
                  onClick={() => {
                    setVestedPrice(String(Number(grant.price!.toFixed(2))));
                    clearError('vestedPrice');
                  }}
                  className="min-h-0 min-w-0 py-1 text-caption font-semibold tabular-nums"
                  style={{ color: 'var(--accent-text)' }}
                >
                  Use live ({formatPrice(grant.price, grant.currency)})
                </Button>
              ) : undefined
            }
          >
            <Input
              id={`${formId}-price`}
              name="vestedPrice"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={vestedPrice}
              onChange={(e) => {
                setVestedPrice(e.target.value);
                clearError('vestedPrice');
              }}
              placeholder="Optional…"
              className="tabular-nums"
              aria-invalid={Boolean(errors.vestedPrice)}
            />
            {errors.vestedPrice && (
              <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                {errors.vestedPrice}
              </p>
            )}
          </Field>

          {/* Withheld for tax (only expanded when relevant) */}
          {showWithheld ? (
            <Field
              label="Shares withheld for tax"
              htmlFor={`${formId}-withheld`}
              help={unitsNum > 0 ? `${Number(netPreview.toFixed(4))} net shares received` : undefined}
              aside={
                grant.tax_withhold_pct > 0 && unitsNum > 0 ? (
                  <Button
                    type="button"
                    onClick={() => {
                      setWithheldUnits(String(Math.round(unitsNum * (grant.tax_withhold_pct / 100) * 1000) / 1000));
                      clearError('withheldUnits');
                    }}
                    className="min-h-0 min-w-0 py-1 text-caption font-semibold tabular-nums"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    Use {grant.tax_withhold_pct}%
                  </Button>
                ) : undefined
              }
            >
              <Input
                id={`${formId}-withheld`}
                name="withheldUnits"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={withheldUnits}
                onChange={(e) => {
                  setWithheldUnits(e.target.value);
                  clearError('withheldUnits');
                }}
                placeholder="0"
                className="tabular-nums"
                aria-invalid={Boolean(errors.withheldUnits)}
              />
              {errors.withheldUnits && (
                <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {errors.withheldUnits}
                </p>
              )}
            </Field>
          ) : (
            <Button
              type="button"
              onClick={() => setShowWithheld(true)}
              className="self-start text-caption font-semibold"
              style={{ color: 'var(--accent-text)' }}
            >
              + Record shares withheld for tax
            </Button>
          )}

          <Field label="Notes" htmlFor={`${formId}-notes`}>
            <Input
              id={`${formId}-notes`}
              name="notes"
              autoComplete="off"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional…"
            />
          </Field>

          {tranche && <DeleteButton disabled={saving} label="Remove vest" onConfirm={() => void handleDelete()} />}
        </fieldset>
      </form>
    </Sheet>
  );
}
