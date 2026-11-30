import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ActualAccount, AssetType, EnrichedHolding } from '@shared/types';
import { apiFetch } from '../../lib/api';
import { HIDDEN_VALUE, useFinancialValues } from '../../lib/valueVisibility';
import { Sheet } from '../Sheet';
import { Input } from '@client/components/ui/input';
import { Select } from '@client/components/ui/select';
import { Button } from '@client/components/ui/button';
import { Alert } from '@client/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { DeleteButton, Field, SubmitButton, SymbolTile } from './parts';
import { SymbolSearch } from './SymbolSearch';
import { TYPE_META, accountOptions, changeColor, currencyOptions, visibleUnits } from './format';

interface HoldingSheetProps {
  open: boolean;
  onClose: () => void;
  editing: EnrichedHolding | null;
  initialType: AssetType;
  baseCurrency: string;
  accounts: ActualAccount[];
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}

const TYPE_OPTIONS: Array<{ value: AssetType; label: string }> = [
  { value: 'stock', label: 'Stock' },
  { value: 'etf', label: 'ETF' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'cash', label: 'Cash' },
];

type InvalidField = 'quantity' | 'avgCost' | 'symbol' | 'providerId';
const providerFamily = (type: AssetType) => type === 'stock' || type === 'etf' ? 'yahoo' : type;

export function HoldingSheet({ open, onClose, editing, initialType, baseCurrency: cur, accounts, onSaved, onError }: HoldingSheetProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [assetType, setAssetType] = useState<AssetType>('stock');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [providerId, setProviderId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [avgCost, setAvgCost] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [actualAccountId, setActualAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [initialDraft, setInitialDraft] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<InvalidField, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const draft = JSON.stringify([assetType, symbol, name, providerId, quantity, avgCost, currency, actualAccountId, notes]);

  useEffect(() => {
    if (!open) return;
    setPickerOpen(!editing && initialType !== 'cash');
    setDetailsOpen(false);
    setErrors({});
    setSaveError(null);
    setNotice('');
    if (editing) {
      setAssetType(editing.asset_type);
      setSymbol(editing.symbol);
      setName(editing.name);
      setProviderId(editing.provider_id);
      setQuantity(String(editing.quantity));
      setAvgCost(editing.asset_type === 'cash' || editing.avg_cost > 0 ? String(editing.avg_cost) : '');
      setCurrency(editing.currency);
      setActualAccountId(editing.actual_account_id || '');
      setNotes(editing.notes || '');
      setInitialDraft(JSON.stringify([editing.asset_type, editing.symbol, editing.name, editing.provider_id, String(editing.quantity), editing.asset_type === 'cash' || editing.avg_cost > 0 ? String(editing.avg_cost) : '', editing.currency, editing.actual_account_id || '', editing.notes || '']));
    } else {
      const cash = initialType === 'cash';
      setAssetType(initialType);
      setSymbol(cash ? cur : '');
      setName('');
      setProviderId(cash ? `cash:${cur}` : '');
      setQuantity('');
      setAvgCost(cash ? '1' : '');
      setCurrency(cash ? cur : 'USD');
      setActualAccountId('');
      setNotes('');
      setInitialDraft(JSON.stringify([initialType, cash ? cur : '', '', cash ? `cash:${cur}` : '', '', cash ? '1' : '', cash ? cur : 'USD', '', '']));
    }
  }, [open, editing, initialType, cur]);

  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
  const isCash = assetType === 'cash';
  const hasInstrument = Boolean(symbol.trim() && providerId.trim());

  function focusField(field: InvalidField) {
    // Let an unmounted search/select release its focus before handing it to the position field.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const input = formRef.current?.elements.namedItem(field) as HTMLInputElement | null;
      if (!input) return;
      input.focus({ preventScroll: true });
      const body = input.closest('.sheet-body');
      if (!body) return;
      const bounds = body.getBoundingClientRect();
      const rect = input.getBoundingClientRect();
      if (rect.bottom > bounds.bottom - 12) body.scrollTop += rect.bottom - bounds.bottom + 12;
      else if (rect.top < bounds.top + 12) body.scrollTop += rect.top - bounds.top - 12;
    }));
  }

  function clearError(field: InvalidField) {
    setErrors((current) => ({ ...current, [field]: undefined }));
    setSaveError(null);
  }

  function changeType(next: AssetType) {
    if (next === assetType) return;
    setAssetType(next);
    setErrors({});
    setSaveError(null);
    if (providerFamily(next) !== providerFamily(assetType)) {
      const cash = next === 'cash';
      setCurrency(cash ? cur : 'USD');
      setSymbol(cash ? cur : '');
      setProviderId(cash ? `cash:${cur}` : '');
      setName('');
      setQuantity('');
      setAvgCost(cash ? '1' : '');
      setPickerOpen(!cash);
      setDetailsOpen(false);
      setNotice(cash ? 'Enter the cash balance. The previous asset details were cleared.' : 'Choose an asset and enter its position. The previous asset details were cleared.');
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const qtyNum = Number(quantity);
    const costNum = Number(avgCost || 0);
    const invalid: Partial<Record<InvalidField, string>> = {};
    if (!quantity.trim() || !Number.isFinite(qtyNum) || (isCash ? qtyNum < 0 : qtyNum <= 0)) invalid.quantity = isCash ? 'Enter a cash amount of 0 or more.' : 'Enter a quantity above 0.';
    if (!isCash && (!Number.isFinite(costNum) || costNum < 0)) invalid.avgCost = 'Enter a cost of 0 or more, or leave it blank.';
    if (!isCash && !symbol.trim()) invalid.symbol = 'Choose an asset or enter its symbol.';
    if (!isCash && (!providerId.trim() || providerId.trim().toLowerCase().startsWith('cash:'))) invalid.providerId = assetType === 'crypto' ? 'Choose a coin or enter its CoinGecko ID.' : 'Choose an asset or enter its Yahoo ticker.';
    setErrors(invalid);
    setSaveError(null);
    const firstInvalid = (['symbol', 'providerId', 'quantity', 'avgCost'] as const).find((field) => invalid[field]);
    if (firstInvalid) {
      if (invalid.symbol || invalid.providerId) setDetailsOpen(true);
      focusField(firstInvalid);
      return;
    }
    setSaving(true);
    try {
      const ccy = currency.trim().toUpperCase() || cur;
      const linkedName = actualAccountId ? accountMap.get(actualAccountId) : undefined;
      const defaultCashName = linkedName ? `${linkedName} ${ccy} cash` : `${ccy} cash`;
      const payload = isCash
        ? {
            symbol: ccy,
            name: name.trim() || defaultCashName,
            asset_type: 'cash' as const,
            provider_id: `cash:${ccy}`,
            quantity: qtyNum,
            avg_cost: 1,
            currency: ccy,
            actual_account_id: actualAccountId || null,
            notes: notes.trim() || null,
          }
        : {
            symbol: symbol.trim().toUpperCase(),
            name: name.trim() || symbol.trim().toUpperCase(),
            asset_type: assetType,
            provider_id: providerId.trim() || symbol.trim(),
            quantity: qtyNum,
            avg_cost: costNum,
            currency: ccy,
            actual_account_id: actualAccountId || null,
            notes: notes.trim() || null,
          };
      const label = isCash ? payload.name : payload.symbol;
      if (editing) {
        await apiFetch(`/api/portfolio/holdings/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        onSaved(`Updated ${label}`);
      } else {
        await apiFetch('/api/portfolio/holdings', { method: 'POST', body: JSON.stringify(payload) });
        onSaved(`Added ${label}`);
      }
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save. Try again.';
      setSaveError(message);
      onError(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editing || saving) return;
    setSaveError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/portfolio/holdings/${editing.id}`, { method: 'DELETE' });
      onSaved(`Removed ${editing.asset_type === 'cash' ? editing.name : editing.symbol}`);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not remove this holding. Try again.';
      setSaveError(message);
      onError(message);
    } finally {
      setSaving(false);
    }
  }

  const title = editing ? isCash ? 'Edit cash' : 'Edit holding' : isCash ? 'Add cash' : 'Add holding';
  const subtitle = isCash ? 'Cash held in a brokerage account' : undefined;

  return (
    <Sheet
      financialForm
      open={open}
      dirty={draft !== initialDraft}
      dismissible={!saving}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      layout="tall"
      footer={
        <div className="flex flex-col gap-3">
          {saveError && <Alert as="p" variant="destructive" role="alert">{saveError}</Alert>}
          <SubmitButton form={formId} disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save changes' : isCash ? 'Add cash' : 'Add holding'}
          </SubmitButton>
        </div>
      }
    >
      <form ref={formRef} id={formId} noValidate aria-busy={saving} onSubmit={handleSave}>
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-5 disabled:opacity-70">
          {notice && <p role="status" className="text-caption" style={{ color: 'var(--text-secondary)' }}>{notice}</p>}

          {!isCash && pickerOpen && (
            <div className="flex flex-col gap-4">
              <Field label="Holding type" htmlFor={`${formId}-picker-type`}>
                <Select id={`${formId}-picker-type`} aria-label="Holding type" disabled={saving} value={assetType} onValueChange={changeType} options={TYPE_OPTIONS} />
              </Field>
              <SymbolSearch
                key={assetType}
                disabled={saving}
                type={assetType === 'crypto' ? 'crypto' : assetType === 'etf' ? 'etf' : 'stock'}
                label={assetType === 'crypto' ? 'Find a coin' : 'Find an investment'}
                placeholder={assetType === 'crypto' ? 'Bitcoin, ethereum…' : 'Ticker or company name…'}
                help={assetType === 'crypto' ? undefined : 'Include the exchange if needed, e.g. D05.SI or VWRA.L.'}
                onPick={(hit) => {
                  setAssetType(hit.asset_type);
                  setSymbol(hit.symbol);
                  setName(hit.name);
                  setProviderId(hit.provider_id);
                  setCurrency(hit.currency);
                  setPickerOpen(false);
                  setDetailsOpen(false);
                  setErrors({});
                  setNotice('');
                  focusField('quantity');
                }}
              />
              <div className="flex flex-wrap gap-x-4">
                <Button type="button" className="min-h-11 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => { setPickerOpen(false); setDetailsOpen(true); focusField('symbol'); }}>
                  Enter details manually
                </Button>
                {hasInstrument && <Button type="button" className="min-h-11 text-label" style={{ color: 'var(--text-secondary)' }} onClick={() => setPickerOpen(false)}>Keep current asset</Button>}
              </div>
            </div>
          )}

          {!isCash && hasInstrument && !pickerOpen && (
            <div className="flex items-center gap-3">
              <SymbolTile symbol={symbol} tile={TYPE_META[assetType].tile} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="break-words text-body font-semibold">{name || symbol}</p>
                <p className="break-words text-caption" style={{ color: 'var(--text-muted)' }}>{symbol} · {TYPE_OPTIONS.find((option) => option.value === assetType)?.label}</p>
              </div>
              <Button type="button" className="min-h-11 shrink-0 rounded-lg px-2 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => { setPickerOpen(true); setDetailsOpen(false); }}>Change</Button>
            </div>
          )}

          {isCash ? (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-end gap-3">
                <Field label="Balance" htmlFor={`${formId}-quantity`}>
                  <Input id={`${formId}-quantity`} name="quantity" required type="number" inputMode="decimal" step="any" min="0" value={quantity}
                    onChange={(event) => { setQuantity(event.target.value); clearError('quantity'); }} placeholder="0.00" className="tabular-nums"
                    aria-invalid={Boolean(errors.quantity)} aria-describedby={errors.quantity ? `${formId}-quantity-error` : undefined} />
                </Field>
                <Field label="Currency" htmlFor={`${formId}-currency`}>
                  <Select id={`${formId}-currency`} aria-label="Currency" disabled={saving} value={currency}
                    onValueChange={(value) => { setCurrency(value); setSymbol(value); setProviderId(`cash:${value}`); }} options={currencyOptions()} />
                </Field>
              </div>
              {errors.quantity && <p id={`${formId}-quantity-error`} role="alert" className="-mt-3 text-caption" style={{ color: 'var(--negative)' }}>{errors.quantity}</p>}
              <Field label="Label" htmlFor={`${formId}-name`}>
                <Input id={`${formId}-name`} name="holding_name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} placeholder={`e.g. Brokerage ${currency} cash`} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Quantity" htmlFor={`${formId}-quantity`}>
                <Input
                  id={`${formId}-quantity`}
                  name="quantity"
                  required
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={quantity}
                  onChange={(event) => { setQuantity(event.target.value); clearError('quantity'); }}
                  placeholder="0"
                  className="tabular-nums"
                  aria-invalid={Boolean(errors.quantity)}
                  aria-describedby={errors.quantity ? `${formId}-quantity-error` : undefined}
                />
                {errors.quantity && <p id={`${formId}-quantity-error`} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>{errors.quantity}</p>}
              </Field>
              <div className="flex flex-col gap-1.5">
                <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-end gap-3">
                  <Field label="Average cost per unit" htmlFor={`${formId}-cost`}>
                    <Input id={`${formId}-cost`} name="avgCost" type="number" inputMode="decimal" step="any" min="0" value={avgCost}
                      onChange={(event) => { setAvgCost(event.target.value); clearError('avgCost'); }} placeholder="Optional" className="tabular-nums"
                      aria-invalid={Boolean(errors.avgCost)} aria-describedby={`${formId}-cost-help${errors.avgCost ? ` ${formId}-cost-error` : ''}`} />
                  </Field>
                  <Field label="Currency" htmlFor={`${formId}-currency`}>
                    <Select id={`${formId}-currency`} aria-label="Currency" disabled={saving} value={currency} onValueChange={setCurrency} options={currencyOptions('USD')} />
                  </Field>
                </div>
                <p id={`${formId}-cost-help`} className="text-caption" style={{ color: 'var(--text-muted)' }}>Leave blank if unknown.</p>
                {errors.avgCost && <p id={`${formId}-cost-error`} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>{errors.avgCost}</p>}
              </div>
            </>
          )}

          <Field label="Linked account" htmlFor={`${formId}-account`}>
            <Select id={`${formId}-account`} aria-label="Linked account" disabled={saving} value={actualAccountId}
              onValueChange={(value) => {
                setActualAccountId(value);
                if (isCash && !name.trim() && value) {
                  const accountName = accountMap.get(value);
                  if (accountName) setName(`${accountName} ${currency} cash`);
                }
              }} options={accountOptions(accounts)} />
            <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Included when you sync this account to Actual.</p>
          </Field>

          {isCash && <Field label="Notes" htmlFor={`${formId}-notes`}><Input id={`${formId}-notes`} name="notes" autoComplete="off" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional…" /></Field>}

          <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
            <CollapsibleTrigger asChild>
              <Button type="button" className="group flex min-h-11 w-full items-center justify-between gap-3 text-left text-label">
                Asset details
                <span className="ml-auto text-caption" style={{ color: 'var(--text-muted)' }}>{TYPE_OPTIONS.find((option) => option.value === assetType)?.label}</span>
                <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <div className="flex flex-col gap-4">
                {!(pickerOpen && !isCash) && <Field label="Holding type" htmlFor={`${formId}-type`}><Select id={`${formId}-type`} aria-label="Holding type" disabled={saving} value={assetType} onValueChange={changeType} options={TYPE_OPTIONS} /></Field>}
                {!isCash && <>
                  <Field label="Symbol" htmlFor={`${formId}-symbol`}>
                    <Input id={`${formId}-symbol`} name="symbol" autoComplete="off" spellCheck={false} autoCapitalize="characters" value={symbol}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (assetType !== 'crypto' && (!providerId || providerId === symbol)) { setProviderId(value); clearError('providerId'); }
                        setSymbol(value); clearError('symbol');
                      }} placeholder="e.g. AAPL" aria-invalid={Boolean(errors.symbol)} aria-describedby={errors.symbol ? `${formId}-symbol-error` : undefined} />
                    {errors.symbol && <p id={`${formId}-symbol-error`} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>{errors.symbol}</p>}
                  </Field>
                  <Field label="Name" htmlFor={`${formId}-name`}><Input id={`${formId}-name`} name="holding_name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} placeholder="Defaults to the symbol…" /></Field>
                  <Field label={assetType === 'crypto' ? 'CoinGecko ID' : 'Yahoo ticker'} htmlFor={`${formId}-provider`}>
                    <Input id={`${formId}-provider`} name="providerId" autoComplete="off" autoCapitalize="none" spellCheck={false} value={providerId}
                      onChange={(event) => { setProviderId(event.target.value); clearError('providerId'); }} placeholder={assetType === 'crypto' ? 'e.g. bitcoin' : 'e.g. AAPL'}
                      aria-invalid={Boolean(errors.providerId)} aria-describedby={`${formId}-provider-help${errors.providerId ? ` ${formId}-provider-error` : ''}`} />
                    <p id={`${formId}-provider-help`} className="text-caption" style={{ color: 'var(--text-muted)' }}>{assetType === 'crypto' ? 'The coin’s ID on CoinGecko, which can differ from its symbol.' : 'The symbol used by Yahoo Finance, including its exchange suffix.'}</p>
                    {errors.providerId && <p id={`${formId}-provider-error`} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>{errors.providerId}</p>}
                  </Field>
                </>}
              </div>
            </CollapsibleContent>
          </Collapsible>

          {editing && <Collapsible>
            <CollapsibleTrigger asChild><Button type="button" className="group flex min-h-11 w-full items-center justify-between gap-3 text-left text-label">Current value and performance<ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" /></Button></CollapsibleTrigger>
            <CollapsibleContent className="pt-2"><HoldingSummary holding={editing} baseCurrency={cur} /></CollapsibleContent>
          </Collapsible>}

          {editing && <DeleteButton disabled={saving} label={editing.asset_type === 'cash' ? 'Remove cash balance' : 'Remove holding'} onConfirm={() => void handleDelete()} />}
        </fieldset>
      </form>
    </Sheet>
  );
}

/** Saved position details, available without interrupting the main editing task. */
function HoldingSummary({ holding: h, baseCurrency: cur }: { holding: EnrichedHolding; baseCurrency: string }) {
  const { valuesHidden, formatMoney, formatPct, formatPrice, formatWhole } = useFinancialValues();
  const isCash = h.asset_type === 'cash';
  const signedWhole = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatWhole(Math.abs(n), cur)}`;
  const cells: Array<{ label: string; value: string; color?: string }> = isCash
    ? [
        { label: 'Balance', value: formatMoney(h.quantity, h.currency) },
        { label: h.currency === cur ? 'Currency' : `FX to ${cur}`, value: h.currency === cur ? cur : valuesHidden ? HIDDEN_VALUE : h.fxRateToBase.toFixed(4) },
      ]
    : [
        { label: 'Quantity', value: valuesHidden ? HIDDEN_VALUE : visibleUnits(h.quantity) },
        { label: 'Avg cost', value: h.avg_cost > 0 ? formatPrice(h.avg_cost, h.currency) : '—' },
        {
          label: 'Today',
          value: h.price !== null ? `${formatPrice(h.price, h.priceCurrency)} · ${formatPct(h.change24hPct)}` : '—',
          color: changeColor(h.change24hPct),
        },
        {
          label: 'Total P&L',
          value: h.unrealizedPnlBase !== null && h.avg_cost > 0 ? `${signedWhole(h.unrealizedPnlBase)} · ${formatPct(h.unrealizedPnlPct)}` : '—',
          color: h.avg_cost > 0 ? changeColor(h.unrealizedPnlBase) : undefined,
        },
      ];
  const tile = TYPE_META[h.asset_type].tile;
  return (
    <div className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--bg-subtle)' }}>
      <div className="flex items-center gap-3">
        <SymbolTile symbol={isCash ? h.currency : h.symbol} tile={tile} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
            {isCash ? 'Cash balance' : h.name}
          </span>
          <span className="text-stat tabular-nums">{h.marketValueBase !== null ? formatMoney(h.marketValueBase, cur) : 'Quote unavailable'}</span>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
        {cells.map((c) => (
          <div key={c.label} className="flex min-w-0 flex-col">
            <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>
              {c.label}
            </dt>
            <dd className="break-words text-body font-semibold tabular-nums" style={c.color ? { color: c.color } : undefined}>
              {c.value}
            </dd>
          </div>
        ))}
      </dl>
      {h.stale && (
        <p className="text-caption" style={{ color: 'var(--warning)' }}>
          Showing the last cached price; the live quote could not be fetched.
        </p>
      )}
    </div>
  );
}
