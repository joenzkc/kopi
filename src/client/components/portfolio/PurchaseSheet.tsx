import { useEffect, useId, useRef, useState } from 'react';
import type { ActualAccount, AssetType, EnrichedHolding, HoldingPurchaseResult } from '@shared/types';
import { combinePurchase, sameInstrument } from '@shared/portfolio';
import { ApiError, apiFetch } from '../../lib/api';
import { useFinancialValues } from '../../lib/valueVisibility';
import { Sheet } from '../Sheet';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Select } from '@client/components/ui/select';
import { Field, SubmitButton, SymbolTile } from './parts';
import { SymbolSearch, type SearchHit } from './SymbolSearch';
import { TYPE_META, accountOptions, currencyOptions, visibleUnits } from './format';

interface Props {
  open: boolean;
  onClose: () => void;
  holdings: EnrichedHolding[];
  initialHolding: EnrichedHolding | null;
  initialType: Exclude<AssetType, 'cash'>;
  accounts: ActualAccount[];
  onSaved: (result: HoldingPurchaseResult) => void;
  onRefresh: () => void;
}

// randomUUID is unavailable on an HTTP phone preview; getRandomValues remains available there.
function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function PurchaseSheet({ open, onClose, holdings, initialHolding, initialType, accounts, onSaved, onRefresh }: Props) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const receipt = useRef('');
  const [type, setType] = useState<Exclude<AssetType, 'cash'>>(initialType);
  const [asset, setAsset] = useState<SearchHit | null>(null);
  const [manual, setManual] = useState(false);
  const [manualSymbol, setManualSymbol] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualProvider, setManualProvider] = useState('');
  const [account, setAccount] = useState<string | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [targetId, setTargetId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [fees, setFees] = useState('');
  const [openingCost, setOpeningCost] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState('');
  const { formatMoney, formatPrice } = useFinancialValues();

  useEffect(() => {
    if (!open) return;
    const h = initialHolding;
    setType(h && h.asset_type !== 'cash' ? h.asset_type : initialType);
    setAsset(h && h.asset_type !== 'cash' ? { symbol: h.symbol, name: h.name, asset_type: h.asset_type, provider_id: h.provider_id, currency: h.currency } : null);
    setManual(false); setManualSymbol(''); setManualName(''); setManualProvider('');
    setAccount(h ? h.actual_account_id || '' : null);
    setCurrency(h?.currency || 'USD');
    setTargetId(h?.id || '');
    setQuantity(''); setPrice(''); setFees(''); setOpeningCost('');
    setError(null); setInvalid(''); setSaving(false);
    receipt.current = requestId();
  }, [open, initialHolding?.id, initialType]);

  const candidates = asset && account !== null ? holdings.filter((h) => sameInstrument(h, asset) && (h.actual_account_id || '') === account) : [];
  const target = candidates.length === 1 ? candidates[0] : candidates.find((h) => h.id === targetId);
  const costCurrency = target?.currency || currency;
  const needsOpeningCost = Boolean(target && target.quantity > 0 && target.avg_cost === 0);
  let combined: ReturnType<typeof combinePurchase> | null = null;
  if (asset && account !== null && !(candidates.length > 1 && !target) && quantity.trim() && price.trim() && (!needsOpeningCost || openingCost.trim())) {
    try { combined = combinePurchase(target?.quantity ?? 0, target?.avg_cost || Number(openingCost || 0), Number(quantity), Number(price), Number(fees || 0)); }
    catch { /* Incomplete or invalid input is described when saving. */ }
  }
  const fieldError = (name: string) => invalid === name ? `${id}-error` : undefined;
  const update = (set: (value: string) => void, value: string) => { set(value); setError(null); setInvalid(''); };

  function selectAsset(hit: SearchHit) {
    setAsset(hit); setType(hit.asset_type); setCurrency(hit.currency); setTargetId(''); setOpeningCost(''); setError(null); setManual(false);
    const existing = holdings.filter((holding) => sameInstrument(holding, hit));
    if (existing.length === 1 && account === null) { setAccount(existing[0].actual_account_id || ''); setTargetId(existing[0].id); }
    focusField('quantity');
  }

  function focusField(name: string) {
    requestAnimationFrame(() => {
      const input = (form.current?.elements.namedItem(name) || (name === 'account' ? form.current?.querySelector('button[aria-label="Account"]') : null)) as HTMLElement | null;
      input?.focus({ preventScroll: true });
      const body = input?.closest('.sheet-body');
      if (!body || !input) return;
      const a = input.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      if (a.bottom > b.bottom - 12) body.scrollTop += a.bottom - b.bottom + 12;
      if (a.top < b.top + 12) body.scrollTop += a.top - b.top - 12;
    });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    let message = ''; let field = '';
    if (!asset) { message = 'Choose an asset first.'; field = 'asset_search'; }
    else if (account === null) { message = 'Choose an account, or select Not linked.'; field = 'account'; }
    else if (candidates.length > 1 && !target) message = 'Choose which holding to add this purchase to.';
    else if (!quantity.trim() || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) { message = 'Enter a quantity above 0.'; field = 'quantity'; }
    else if (!price.trim() || !Number.isFinite(Number(price)) || Number(price) < 0) { message = 'Enter the price paid per unit.'; field = 'price'; }
    else if (!Number.isFinite(Number(fees || 0)) || Number(fees || 0) < 0) { message = 'Enter fees of 0 or more.'; field = 'fees'; }
    else if (needsOpeningCost && (!openingCost.trim() || !Number.isFinite(Number(openingCost)) || Number(openingCost) < 0)) { message = 'Enter the current average cost so the new average can be calculated.'; field = 'opening_average_cost'; }
    else if (!combined) message = 'Check the quantity and costs.';
    if (message) { setError(message); setInvalid(field); if (field) focusField(field); return; }
    setSaving(true); setError(null);
    try {
      const result = await apiFetch<HoldingPurchaseResult>('/api/portfolio/holdings/purchase', {
        method: 'POST', body: JSON.stringify({
          request_id: receipt.current,
          holding_id: target?.id,
          symbol: asset!.symbol, name: asset!.name, asset_type: asset!.asset_type, provider_id: asset!.provider_id,
          actual_account_id: account || null, currency: costCurrency,
          quantity: Number(quantity), price: Number(price), fees: Number(fees || 0),
          previous_quantity: target?.quantity, previous_average_cost: target?.avg_cost,
          opening_average_cost: needsOpeningCost ? Number(openingCost) : undefined,
        }),
      });
      onSaved(result); onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not record the purchase. Try again.');
      if (reason instanceof ApiError && reason.status === 409) onRefresh();
    } finally { setSaving(false); }
  }

  return <Sheet open={open} onClose={onClose} title={type === 'crypto' ? 'Add crypto' : 'Add stock'} financialForm layout="tall"
    dirty={Boolean(quantity || price || fees || openingCost || (asset && !initialHolding))} dismissible={!saving}
    footer={<div className="flex flex-col gap-3">{error && <Alert as="p" id={`${id}-error`} variant="destructive">{error}</Alert>}<SubmitButton form={id} disabled={saving}>{saving ? 'Recording…' : 'Record purchase'}</SubmitButton></div>}>
    <form ref={form} id={id} noValidate aria-busy={saving} onSubmit={save}>
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-5 disabled:opacity-70">
        {asset ? <div className="flex items-center gap-3"><SymbolTile symbol={asset.symbol} tile={TYPE_META[asset.asset_type].tile} /><div className="min-w-0 flex-1"><p className="break-words text-body font-semibold">{asset.name}</p><p className="text-caption" style={{ color: 'var(--text-muted)' }}>{asset.symbol}</p></div>
          {!initialHolding && <Button type="button" className="min-h-11 px-2 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => { setAsset(null); setError(null); }}>Choose another</Button>}</div>
          : <><Field label="Investment type" htmlFor={`${id}-type`}><Select id={`${id}-type`} aria-label="Investment type" value={type} disabled={saving} onValueChange={(value) => { setType(value); setManualSymbol(''); setManualName(''); setManualProvider(''); }} options={[{ value: 'stock', label: 'Stock' }, { value: 'etf', label: 'ETF' }, { value: 'crypto', label: 'Crypto' }]} /></Field>
            {!manual ? <><SymbolSearch key={type} disabled={saving} type={type} label={type === 'crypto' ? 'Find a coin' : 'Find an investment'} placeholder="Search by name or symbol…" onPick={selectAsset} />
              <Button type="button" className="-mt-3 min-h-11 self-start text-label" style={{ color: 'var(--accent-text)' }} onClick={() => setManual(true)}>Enter asset manually</Button></>
              : <div className="flex flex-col gap-4">
                <Field label="Symbol" htmlFor={`${id}-manual-symbol`}><Input id={`${id}-manual-symbol`} name="manual_symbol" value={manualSymbol} autoComplete="off" spellCheck={false} onChange={(event) => { if (type !== 'crypto' && (!manualProvider || manualProvider === manualSymbol)) setManualProvider(event.target.value); setManualSymbol(event.target.value); }} placeholder="e.g. AAPL" /></Field>
                <Field label="Name (optional)" htmlFor={`${id}-manual-name`}><Input id={`${id}-manual-name`} value={manualName} autoComplete="off" onChange={(event) => setManualName(event.target.value)} placeholder="Defaults to symbol…" /></Field>
                <Field label={type === 'crypto' ? 'CoinGecko ID' : 'Yahoo ticker'} htmlFor={`${id}-manual-provider`}><Input id={`${id}-manual-provider`} value={manualProvider} autoComplete="off" spellCheck={false} autoCapitalize="none" onChange={(event) => setManualProvider(event.target.value)} placeholder={type === 'crypto' ? 'e.g. bitcoin' : 'e.g. AAPL'} /></Field>
                <div className="flex gap-4"><Button type="button" className="min-h-11 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => {
                  if (!manualSymbol.trim() || !manualProvider.trim()) { setError('Enter the symbol and quote identifier.'); return; }
                  selectAsset({ symbol: manualSymbol.trim().toUpperCase(), name: manualName.trim() || manualSymbol.trim().toUpperCase(), asset_type: type, provider_id: manualProvider.trim(), currency });
                }}>Use asset</Button><Button type="button" className="min-h-11 text-label" style={{ color: 'var(--text-secondary)' }} onClick={() => setManual(false)}>Search instead</Button></div>
              </div>}
          </>}
        <Field label="Account" htmlFor={`${id}-account`}><Select id={`${id}-account`} aria-label="Account" aria-invalid={invalid === 'account' || undefined} aria-describedby={fieldError('account')} placeholder="Choose account…" disabled={saving} value={account} onValueChange={(value) => { setAccount(value); setTargetId(''); setOpeningCost(''); setError(null); if (invalid === 'account') setInvalid(''); }} options={accountOptions(accounts)} /></Field>
        {candidates.length > 1 && <Field label="Add to holding" htmlFor={`${id}-target`}><Select id={`${id}-target`} aria-label="Add to holding" value={targetId} disabled={saving} onValueChange={(value) => { setTargetId(value); setOpeningCost(''); }} options={candidates.map((h) => ({ value: h.id, label: `${visibleUnits(h.quantity)} units · ${h.currency} · ${formatPrice(h.avg_cost, h.currency)}` }))} /></Field>}
        {target && <p className="text-body tabular-nums" style={{ color: 'var(--text-secondary)' }}>You hold {visibleUnits(target.quantity)} {type === 'crypto' ? 'units' : 'shares'}{target.avg_cost > 0 ? ` at ${formatPrice(target.avg_cost, target.currency)} each` : ', with no average cost recorded'}.</p>}
        <Field label={type === 'crypto' ? 'Units purchased' : 'Shares purchased'} htmlFor={`${id}-quantity`}><Input id={`${id}-quantity`} name="quantity" type="number" inputMode="decimal" step="any" min="0" value={quantity} onChange={(e) => update(setQuantity, e.target.value)} placeholder="0" className="tabular-nums" aria-invalid={invalid === 'quantity' || undefined} aria-describedby={fieldError('quantity')} /></Field>
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-end gap-3">
          <Field label={type === 'crypto' ? 'Price per unit' : 'Price per share'} htmlFor={`${id}-price`}><Input id={`${id}-price`} name="price" type="number" inputMode="decimal" step="any" min="0" value={price} onChange={(e) => update(setPrice, e.target.value)} placeholder="0.00" className="tabular-nums" aria-invalid={invalid === 'price' || undefined} aria-describedby={fieldError('price')} /></Field>
          <Field label="Currency" htmlFor={`${id}-currency`}>{target ? <Input id={`${id}-currency`} aria-label="Purchase currency" value={costCurrency} readOnly autoComplete="off" /> : <Select id={`${id}-currency`} aria-label="Purchase currency" disabled={saving} value={costCurrency} onValueChange={setCurrency} options={currencyOptions()} />}</Field>
        </div>
        {target && <p className="-mt-3 text-caption" style={{ color: 'var(--text-muted)' }}>Enter costs in {costCurrency}, the currency used by this holding.</p>}
        <Field label={`Fees (${costCurrency}, optional)`} htmlFor={`${id}-fees`}><Input id={`${id}-fees`} name="fees" type="number" inputMode="decimal" step="any" min="0" value={fees} onChange={(e) => update(setFees, e.target.value)} placeholder="0.00" className="tabular-nums" aria-invalid={invalid === 'fees' || undefined} aria-describedby={fieldError('fees')} /></Field>
        {needsOpeningCost && <Field label={`Current average cost (${costCurrency})`} htmlFor={`${id}-opening`}><Input id={`${id}-opening`} name="opening_average_cost" type="number" inputMode="decimal" step="any" min="0" value={openingCost} onChange={(e) => update(setOpeningCost, e.target.value)} placeholder="0.00" className="tabular-nums" aria-invalid={invalid === 'opening_average_cost' || undefined} aria-describedby={fieldError('opening_average_cost')} /><p className="text-caption" style={{ color: 'var(--text-muted)' }}>The previous cost is missing. Add it to calculate an accurate new average.</p></Field>}
        {combined && <section aria-label="After this purchase" className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <h3 className="text-label font-semibold">After this purchase</h3><dl className="flex flex-col gap-2 text-body tabular-nums">
            <div className="flex justify-between gap-3"><dt style={{ color: 'var(--text-muted)' }}>Total {type === 'crypto' ? 'units' : 'shares'}</dt><dd className="break-words text-right font-semibold">{visibleUnits(combined.quantity)}</dd></div>
            <div className="flex justify-between gap-3"><dt style={{ color: 'var(--text-muted)' }}>Average cost</dt><dd className="break-words text-right font-semibold">{formatPrice(combined.averageCost, costCurrency)}</dd></div>
            <div className="flex justify-between gap-3"><dt style={{ color: 'var(--text-muted)' }}>Purchase total</dt><dd className="break-words text-right font-semibold">{formatMoney(combined.purchaseCost, costCurrency)}</dd></div>
          </dl><p className="text-caption" style={{ color: 'var(--text-muted)' }}>{target ? 'Adds to your existing holding.' : 'Creates a new holding.'} Fees are included in the average cost.</p>
        </section>}
      </fieldset>
    </form>
  </Sheet>;
}
