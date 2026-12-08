import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ActualAccount, EnrichedHolding, EnrichedRsuGrant, EnrichedRsuTranche, RsuTransferResult } from '@shared/types';
import { combinePurchase, sameInstrument } from '@shared/portfolio';
import { apiFetch } from '../lib/api';
import { useFinancialValues } from '../lib/valueVisibility';
import { Sheet } from './Sheet';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Select } from '@client/components/ui/select';
import { Field, SubmitButton } from './portfolio/parts';
import { accountOptions, formatShortDate, visibleUnits } from './portfolio/format';

interface RsuTransferSheetProps {
  open: boolean;
  onClose: () => void;
  grant: EnrichedRsuGrant | null;
  /** When provided, transfers just this tranche; when null, transfers all currently vested/held tranches of the grant. */
  tranche: EnrichedRsuTranche | null;
  holdings: EnrichedHolding[];
  accounts: ActualAccount[];
  baseCurrency: string;
  onTransferred: (result: RsuTransferResult, accountName: string | null) => void;
}

export function RsuTransferSheet({
  open,
  onClose,
  grant,
  tranche,
  holdings,
  accounts,
  baseCurrency,
  onTransferred,
}: RsuTransferSheetProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { formatMoney, formatPrice } = useFinancialValues();

  const [accountId, setAccountId] = useState('');
  const [costPerShare, setCostPerShare] = useState('');
  const [withheldUnits, setWithheldUnits] = useState('0');
  const [showWithheld, setShowWithheld] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialDraft, setInitialDraft] = useState('');

  const targetTranches = useMemo(() => {
    if (!grant) return [] as EnrichedRsuTranche[];
    if (tranche) return [tranche];
    return grant.tranches.filter((t) => t.effectiveStatus === 'vested');
  }, [grant, tranche]);

  const matchingHoldings = useMemo(() => {
    if (!grant) return [] as EnrichedHolding[];
    const shape = { asset_type: 'stock' as const, provider_id: grant.provider_id.toUpperCase() };
    const ccy = grant.currency.toUpperCase();
    return holdings.filter(
      (h) => h.asset_type === 'stock' && sameInstrument(h, shape) && h.currency.toUpperCase() === ccy,
    );
  }, [grant, holdings]);

  useEffect(() => {
    if (!open || !grant) return;
    setError(null);

    const targets = tranche
      ? [tranche]
      : grant.tranches.filter((t) => t.effectiveStatus === 'vested');

    // Prefer an account that already holds this ticker, then the grant's linked account, then first off-budget broker account.
    const existingWithAccount = matchingHoldings.find((h) => h.actual_account_id);
    const defaultAccount =
      existingWithAccount?.actual_account_id ??
      matchingHoldings[0]?.actual_account_id ??
      grant.actual_account_id ??
      accounts.find((a) => a.offbudget)?.id ??
      '';

    // Default cost basis per share: weighted vest price if set, else live quote, else grant price.
    let defaultCost = '';
    if (targets.length === 1) {
      const t = targets[0];
      const p = t.vested_price ?? grant.price ?? (grant.grant_price > 0 ? grant.grant_price : null);
      if (p !== null && Number.isFinite(p)) defaultCost = String(Number(p.toFixed(4)));
    } else if (targets.length > 1) {
      let weightedSum = 0;
      let weightUnits = 0;
      for (const t of targets) {
        const p = t.vested_price ?? grant.price ?? (grant.grant_price > 0 ? grant.grant_price : null);
        if (p !== null && Number.isFinite(p) && t.netUnits > 0) {
          weightedSum += p * t.netUnits;
          weightUnits += t.netUnits;
        }
      }
      if (weightUnits > 0) defaultCost = String(Number((weightedSum / weightUnits).toFixed(4)));
    }

    const initialWithheld = tranche
      ? String(
          tranche.withheld_units > 0 || tranche.status === 'vested'
            ? tranche.withheld_units
            : Number(((tranche.units * grant.tax_withhold_pct) / 100).toFixed(4)),
        )
      : '0';

    setAccountId(defaultAccount);
    setCostPerShare(defaultCost);
    setWithheldUnits(initialWithheld);
    setShowWithheld(Boolean(tranche && (grant.tax_withhold_pct > 0 || tranche.withheld_units > 0)));
    setInitialDraft(JSON.stringify([defaultAccount, defaultCost, initialWithheld]));
  }, [open, grant, tranche, matchingHoldings, accounts]);

  if (!grant) return null;

  const draft = JSON.stringify([accountId, costPerShare, withheldUnits]);
  const isSingle = Boolean(tranche);
  const withheldNum = isSingle ? Number(withheldUnits || 0) : 0;
  const netUnits = isSingle && tranche
    ? Math.max(0, tranche.units - (Number.isFinite(withheldNum) ? withheldNum : 0))
    : targetTranches.reduce((sum, t) => sum + t.netUnits, 0);

  const costNum = costPerShare.trim() === '' ? 0 : Number(costPerShare);
  const validCost = Number.isFinite(costNum) && costNum >= 0;
  const targetAccountId = accountId || null;

  const matchedHolding = matchingHoldings.find((h) => (h.actual_account_id || null) === targetAccountId) ?? null;
  const accountName = targetAccountId ? accounts.find((a) => a.id === targetAccountId)?.name ?? null : null;

  const combinedPreview =
    matchedHolding && netUnits > 0 && validCost
      ? (() => {
          try {
            return combinePurchase(matchedHolding.quantity, matchedHolding.avg_cost, netUnits, costNum, 0);
          } catch {
            return null;
          }
        })()
      : null;

  const estValueBase =
    grant.price !== null && netUnits > 0 ? netUnits * grant.price * grant.fxRateToBase : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!grant || saving) return;

    if (isSingle && tranche) {
      if (!Number.isFinite(withheldNum) || withheldNum < 0 || withheldNum > tranche.units) {
        setError('Withheld shares must be between 0 and vested shares.');
        return;
      }
    }
    if (netUnits <= 0) {
      setError('Net shares to transfer must be greater than 0.');
      return;
    }
    if (!validCost) {
      setError('Enter a valid cost basis per share.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        tranche_ids: targetTranches.map((t) => t.id),
        actual_account_id: targetAccountId,
        holding_id: matchedHolding?.id ?? null,
        cost_per_share: costNum,
        ...(isSingle ? { withheld_units: withheldNum } : {}),
      };
      const result = await apiFetch<RsuTransferResult>(`/api/portfolio/rsus/${grant.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onTransferred(result, accountName);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not transfer shares.');
    } finally {
      setSaving(false);
    }
  }

  const subtitle = tranche
    ? `${formatShortDate(tranche.vest_date)} vest · ${grant.grant_name || grant.name}`
    : `${targetTranches.length} vested ${targetTranches.length === 1 ? 'tranche' : 'tranches'} · ${grant.grant_name || grant.name}`;

  const footer = (
    <div className="flex flex-col gap-2">
      {error && (
        <Alert as="p" variant="destructive">
          {error}
        </Alert>
      )}
      <SubmitButton form={formId} disabled={saving || netUnits <= 0 || targetTranches.length === 0}>
        {saving ? 'Transferring…' : `Transfer ${visibleUnits(netUnits)} ${grant.symbol} to broker`}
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
      title={`Transfer ${grant.symbol} to broker`}
      subtitle={subtitle}
      footer={footer}
    >
      <form id={formId} ref={formRef} noValidate aria-busy={saving} onSubmit={handleSubmit}>
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 disabled:opacity-70">
          {/* Source summary */}
          <div className="flex items-baseline justify-between gap-3 border-b pb-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-col">
              <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                Shares moving
              </span>
              <span className="text-stat tabular-nums">
                {visibleUnits(netUnits)} {grant.symbol}
              </span>
            </div>
            {estValueBase !== null && (
              <div className="flex flex-col items-end">
                <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  Current value
                </span>
                <span className="text-body font-semibold tabular-nums">
                  {formatMoney(estValueBase, baseCurrency)}
                </span>
              </div>
            )}
          </div>

          <Field
            label="Broker account"
            htmlFor={`${formId}-account`}
            help={
              matchedHolding
                ? `Adds to your existing ${matchedHolding.name} (${matchedHolding.symbol}) stock holding.`
                : `Creates a new ${grant.symbol} holding under Stocks.`
            }
          >
            <Select
              id={`${formId}-account`}
              aria-label="Broker account"
              value={accountId}
              onValueChange={(v) => {
                setAccountId(v);
                setError(null);
              }}
              options={accountOptions(accounts)}
            />
          </Field>

          <Field
            label={`Cost basis per share (${grant.currency})`}
            htmlFor={`${formId}-cost`}
            help="Usually the vest-date price. Blends with your holding's average cost."
            aside={
              grant.price !== null && costPerShare !== String(Number(grant.price.toFixed(2))) ? (
                <Button
                  type="button"
                  onClick={() => {
                    setCostPerShare(String(Number(grant.price!.toFixed(2))));
                    setError(null);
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
              id={`${formId}-cost`}
              name="costPerShare"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={costPerShare}
              onChange={(e) => {
                setCostPerShare(e.target.value);
                setError(null);
              }}
              placeholder="0.00"
              className="tabular-nums"
            />
          </Field>

          {isSingle && tranche && (
            showWithheld ? (
              <Field
                label="Shares withheld for tax"
                htmlFor={`${formId}-withheld`}
                help={`${visibleUnits(tranche.units)} gross − ${visibleUnits(Number.isFinite(withheldNum) ? withheldNum : 0)} withheld = ${visibleUnits(netUnits)} net`}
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
                    setError(null);
                  }}
                  placeholder="0"
                  className="tabular-nums"
                />
              </Field>
            ) : (
              <Button
                type="button"
                onClick={() => setShowWithheld(true)}
                className="min-h-11 self-start text-caption font-semibold"
                style={{ color: 'var(--accent-text)' }}
              >
                + Record shares withheld for tax
              </Button>
            )
          )}

          {/* Hairline-divided transfer result preview */}
          <dl className="flex flex-col gap-2 border-t pt-3.5 text-caption tabular-nums" style={{ borderColor: 'var(--border-subtle)' }}>
            {matchedHolding && combinedPreview ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <dt style={{ color: 'var(--text-muted)' }}>Stock position</dt>
                  <dd className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <span>{visibleUnits(matchedHolding.quantity)} sh</span>
                    <ArrowRight className="h-3 w-3" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                    <span style={{ color: 'var(--accent-text)' }}>{visibleUnits(combinedPreview.quantity)} sh</span>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt style={{ color: 'var(--text-muted)' }}>New average cost</dt>
                  <dd className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {combinedPreview.averageCost > 0 ? formatPrice(combinedPreview.averageCost, grant.currency) : 'Not set'}
                  </dd>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <dt style={{ color: 'var(--text-muted)' }}>New holding</dt>
                <dd className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {visibleUnits(netUnits)} {grant.symbol}
                  {validCost && costNum > 0 ? ` · ${formatPrice(costNum, grant.currency)}` : ''}
                </dd>
              </div>
            )}
            <p className="pt-1 text-caption text-pretty" style={{ color: 'var(--text-muted)' }}>
              {targetTranches.length === 1 ? 'This vest' : `These ${targetTranches.length} vests`} will be marked as transferred under RSUs so shares are never double-counted.
            </p>
          </dl>
        </fieldset>
      </form>
    </Sheet>
  );
}
