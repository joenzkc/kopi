import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { EnrichedMilesPool, MilesPoolKind, MilesPresetId } from '@shared/types';
import {
  formatCompactNumber,
  formatMiles,
  formatSignedPoints,
  fromEquivalentMiles,
  getMilesPreset,
  MILES_PRESETS,
  toEquivalentMiles,
} from '@shared/miles';
import { localISODate } from '../../lib/recent';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Segmented } from '@client/components/ui/segmented';
import { Select } from '@client/components/ui/select';

function parseNum(raw: string): number {
  const cleaned = raw.replace(/[,\s]/g, '').trim();
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

const muted = { color: 'var(--text-muted)' };
const secondary = { color: 'var(--text-secondary)' };

function chipStyle(active: boolean): React.CSSProperties {
  return active
    ? {
        backgroundColor: 'var(--accent-soft)',
        color: 'var(--accent-text)',
        border: '1px solid var(--accent-border)',
      }
    : {
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-secondary)',
        border: '1px solid transparent',
      };
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
      {message}
    </p>
  );
}

// --- 1. Create / Edit Pool Form ---

export interface PoolFormValues {
  name: string;
  preset: MilesPresetId;
  kind: MilesPoolKind;
  unit_label: string;
  ratio_points: number;
  ratio_miles: number;
  transfer_block_points: number;
  transfer_fee_sgd: number;
  cards_note: string;
  expiry_rule: string;
  next_expiry_date: string | null;
  next_expiry_points: number | null;
  balance: number;
}

interface PoolFormProps {
  editing: EnrichedMilesPool | null;
  initialPreset?: MilesPresetId;
  baseCurrency: string;
  saving: boolean;
  compact?: boolean;
  onSubmit: (values: PoolFormValues) => Promise<void>;
  onDelete?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function PoolForm({
  editing,
  initialPreset = 'krisflyer',
  baseCurrency,
  saving,
  compact = false,
  onSubmit,
  onDelete,
  onDirtyChange,
}: PoolFormProps) {
  const seed = editing ? undefined : getMilesPreset(initialPreset);
  const [preset, setPreset] = useState<MilesPresetId>(editing?.preset ?? (seed?.id ?? 'custom'));
  const [name, setName] = useState(editing?.name ?? seed?.name ?? '');
  const [kind, setKind] = useState<MilesPoolKind>(editing?.kind ?? seed?.kind ?? 'bank_points');
  const [unitLabel, setUnitLabel] = useState(editing?.unit_label ?? seed?.unitLabel ?? 'pts');
  const [ratioPoints, setRatioPoints] = useState(String(editing?.ratio_points ?? seed?.ratioPoints ?? 1));
  const [ratioMiles, setRatioMiles] = useState(String(editing?.ratio_miles ?? seed?.ratioMiles ?? 1));
  const [blockPoints, setBlockPoints] = useState(String(editing?.transfer_block_points ?? seed?.transferBlockPoints ?? 0));
  const [feeSgd, setFeeSgd] = useState(String(editing?.transfer_fee_sgd ?? seed?.transferFeeSgd ?? 0));
  const [cardsNote, setCardsNote] = useState(editing?.cards_note ?? seed?.defaultCardsNote ?? '');
  const [expiryRule, setExpiryRule] = useState(editing?.expiry_rule ?? seed?.expiryRule ?? '');
  const [nextExpiryDate, setNextExpiryDate] = useState(editing?.next_expiry_date ?? '');
  const [nextExpiryPoints, setNextExpiryPoints] = useState(
    editing?.next_expiry_points != null ? formatCompactNumber(editing.next_expiry_points) : '',
  );
  const [balance, setBalance] = useState(editing ? String(editing.balance) : '');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const balanceRef = useRef<HTMLInputElement>(null);
  const unitRef = useRef<HTMLInputElement>(null);
  const ratioPtsRef = useRef<HTMLInputElement>(null);
  const blockRef = useRef<HTMLInputElement>(null);
  const feeRef = useRef<HTMLInputElement>(null);
  const expiryAmtRef = useRef<HTMLInputElement>(null);

  const [initialSnapshot] = useState(() =>
    JSON.stringify([
      preset,
      name,
      kind,
      unitLabel,
      ratioPoints,
      ratioMiles,
      blockPoints,
      feeSgd,
      cardsNote,
      expiryRule,
      nextExpiryDate,
      nextExpiryPoints,
      balance,
    ]),
  );

  useEffect(() => {
    const current = JSON.stringify([
      preset,
      name,
      kind,
      unitLabel,
      ratioPoints,
      ratioMiles,
      blockPoints,
      feeSgd,
      cardsNote,
      expiryRule,
      nextExpiryDate,
      nextExpiryPoints,
      balance,
    ]);
    onDirtyChange?.(current !== initialSnapshot);
  }, [
    preset,
    name,
    kind,
    unitLabel,
    ratioPoints,
    ratioMiles,
    blockPoints,
    feeSgd,
    cardsNote,
    expiryRule,
    nextExpiryDate,
    nextExpiryPoints,
    balance,
    initialSnapshot,
    onDirtyChange,
  ]);

  function applyPreset(nextId: MilesPresetId) {
    setPreset(nextId);
    setFieldErrors({});
    setSubmitError(null);
    if (nextId === 'custom') {
      setName('');
      setKind('bank_points');
      setUnitLabel('pts');
      setRatioPoints('1');
      setRatioMiles('1');
      setBlockPoints('0');
      setFeeSgd('0');
      setCardsNote('');
      setExpiryRule('');
      return;
    }
    const p = getMilesPreset(nextId);
    if (!p) return;
    setName(p.name);
    setKind(p.kind);
    setUnitLabel(p.unitLabel);
    setRatioPoints(String(p.ratioPoints));
    setRatioMiles(String(p.ratioMiles));
    setBlockPoints(String(p.transferBlockPoints));
    setFeeSgd(String(p.transferFeeSgd));
    setCardsNote(p.defaultCardsNote);
    setExpiryRule(p.expiryRule);
  }

  const parsedRatioPts = parseNum(ratioPoints);
  const parsedRatioMi = parseNum(ratioMiles);
  const parsedBlock = blockPoints.trim() === '' ? 0 : parseNum(blockPoints);
  const blockMilesPreview =
    kind === 'bank_points' && parsedBlock > 0 && parsedRatioPts > 0 && parsedRatioMi > 0
      ? toEquivalentMiles(parsedBlock, parsedRatioPts, parsedRatioMi)
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const errors: Record<string, string> = {};
    const trimmedName = name.trim();
    const trimmedUnit = kind === 'airline' ? (unitLabel.trim() || 'miles') : unitLabel.trim();
    const rp = kind === 'airline' ? 1 : parseNum(ratioPoints);
    const rm = kind === 'airline' ? 1 : parseNum(ratioMiles);
    const bp = blockPoints.trim() === '' ? 0 : parseNum(blockPoints);
    const fee = feeSgd.trim() === '' ? 0 : parseNum(feeSgd);
    const bal = balance.trim() === '' ? 0 : parseNum(balance);
    const trimmedExpiryDate = nextExpiryDate.trim();
    const expPts = trimmedExpiryDate && nextExpiryPoints.trim() !== '' ? parseNum(nextExpiryPoints) : null;

    if (!trimmedName) errors.name = 'Enter a pool name.';
    if (!editing && (!Number.isFinite(bal) || bal < 0)) errors.balance = 'Enter zero or a positive balance.';
    if (kind === 'bank_points') {
      if (!trimmedUnit) errors.unit = 'Enter a unit (e.g. pts, UNI$).';
      if (!Number.isFinite(rp) || rp <= 0 || !Number.isFinite(rm) || rm <= 0) {
        errors.ratio = 'Conversion numbers must be greater than zero.';
      }
      if (!Number.isFinite(bp) || bp < 0) errors.block = 'Transfer block must be zero or more.';
      if (!Number.isFinite(fee) || fee < 0) errors.fee = 'Transfer fee must be zero or more.';
    }
    if (expPts !== null && (!Number.isFinite(expPts) || expPts <= 0)) {
      errors.expiryAmt = 'Expiring amount must be greater than zero.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      if (errors.name) nameRef.current?.focus();
      else if (errors.balance) balanceRef.current?.focus();
      else if (errors.unit) unitRef.current?.focus();
      else if (errors.ratio) ratioPtsRef.current?.focus();
      else if (errors.block) blockRef.current?.focus();
      else if (errors.fee) feeRef.current?.focus();
      else if (errors.expiryAmt) expiryAmtRef.current?.focus();
      return;
    }

    setFieldErrors({});
    try {
      await onSubmit({
        name: trimmedName,
        preset,
        kind,
        unit_label: trimmedUnit,
        ratio_points: rp,
        ratio_miles: rm,
        transfer_block_points: kind === 'airline' ? 0 : bp,
        transfer_fee_sgd: kind === 'airline' ? 0 : fee,
        cards_note: cardsNote.trim(),
        expiry_rule: expiryRule.trim(),
        next_expiry_date: trimmedExpiryDate || null,
        next_expiry_points: expPts,
        balance: editing ? editing.balance : bal,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not save pool');
    }
  }

  const chipHeight = compact ? 'h-9 min-h-0' : 'min-h-11';

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <fieldset disabled={saving} className="flex flex-col gap-3.5">
        {!editing && (
          <div className="flex flex-col gap-1.5">
            <span className="text-label" style={secondary}>Preset</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pool presets">
              {[...MILES_PRESETS.map((p) => ({ id: p.id, label: p.shortLabel })), { id: 'custom' as const, label: 'Custom' }].map((item) => {
                const active = preset === item.id;
                return (
                  <Button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => applyPreset(item.id)}
                    className={`${chipHeight} rounded-full px-3.5 text-caption font-semibold transition`}
                    style={chipStyle(active)}
                  >
                    {item.label}
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-pool-name" className="text-label" style={secondary}>
            Pool name
          </Label>
          <Input
            ref={nameRef}
            id="miles-pool-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: '' }));
            }}
            aria-invalid={Boolean(fieldErrors.name) || undefined}
            aria-describedby={fieldErrors.name ? 'miles-pool-name-err' : undefined}
            placeholder="e.g. Citi Rewards"
            maxLength={80}
          />
          <FieldError id="miles-pool-name-err" message={fieldErrors.name} />
        </div>

        {!editing && (
          <div className="flex flex-col gap-1.5">
            <span className="text-label" style={secondary}>Pool type</span>
            <Segmented
              ariaLabel="Pool type"
              value={kind}
              onChange={(next) => {
                setKind(next);
                setFieldErrors({});
                if (next === 'airline') {
                  setUnitLabel('miles');
                  setRatioPoints('1');
                  setRatioMiles('1');
                  setBlockPoints('0');
                  setFeeSgd('0');
                }
              }}
              color="var(--bg-surface)"
              activeTextColor="var(--text-primary)"
              className={compact ? undefined : '[&_button]:min-h-11'}
              options={[
                { value: 'bank_points', label: 'Bank points' },
                { value: 'airline', label: 'Airline miles' },
              ]}
            />
          </div>
        )}

        {!editing && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-pool-balance" className="text-label" style={secondary}>
              Starting balance ({kind === 'airline' ? 'miles' : unitLabel || 'pts'})
            </Label>
            <Input
              ref={balanceRef}
              id="miles-pool-balance"
              type="text"
              inputMode="decimal"
              value={balance}
              onChange={(e) => {
                setBalance(e.target.value);
                if (fieldErrors.balance) setFieldErrors((f) => ({ ...f, balance: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.balance) || undefined}
              aria-describedby={fieldErrors.balance ? 'miles-pool-balance-err' : undefined}
              placeholder="0"
              className="tabular-nums"
            />
            <FieldError id="miles-pool-balance-err" message={fieldErrors.balance} />
          </div>
        )}

        {kind === 'airline' ? (
          <p className="rounded-2xl px-3.5 py-2.5 text-caption" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
            Airline pools track miles 1:1 with no conversion block minimum.
          </p>
        ) : (
          <div className="flex flex-col gap-3 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="miles-unit" className="text-label" style={secondary}>
                  Unit
                </Label>
                <Input
                  ref={unitRef}
                  id="miles-unit"
                  value={unitLabel}
                  onChange={(e) => setUnitLabel(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.unit) || undefined}
                  aria-describedby={fieldErrors.unit ? 'miles-unit-err' : undefined}
                  placeholder="pts"
                  maxLength={16}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="miles-ratio-pts" className="text-label" style={secondary}>
                  Points
                </Label>
                <Input
                  ref={ratioPtsRef}
                  id="miles-ratio-pts"
                  type="text"
                  inputMode="decimal"
                  value={ratioPoints}
                  onChange={(e) => setRatioPoints(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.ratio) || undefined}
                  aria-describedby={fieldErrors.ratio ? 'miles-ratio-err' : undefined}
                  className="tabular-nums"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="miles-ratio-mi" className="text-label" style={secondary}>
                  = Miles
                </Label>
                <Input
                  id="miles-ratio-mi"
                  type="text"
                  inputMode="decimal"
                  value={ratioMiles}
                  onChange={(e) => setRatioMiles(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.ratio) || undefined}
                  aria-describedby={fieldErrors.ratio ? 'miles-ratio-err' : undefined}
                  className="tabular-nums"
                />
              </div>
            </div>
            <FieldError id="miles-unit-err" message={fieldErrors.unit} />
            <FieldError id="miles-ratio-err" message={fieldErrors.ratio} />

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="miles-block" className="text-label" style={secondary}>
                  Transfer block ({unitLabel || 'pts'})
                </Label>
                <Input
                  ref={blockRef}
                  id="miles-block"
                  type="text"
                  inputMode="decimal"
                  value={blockPoints}
                  onChange={(e) => setBlockPoints(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.block) || undefined}
                  aria-describedby={fieldErrors.block ? 'miles-block-err' : undefined}
                  placeholder="5,000"
                  className="tabular-nums"
                />
                <FieldError id="miles-block-err" message={fieldErrors.block} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="miles-fee" className="text-label" style={secondary}>
                  Transfer fee ({baseCurrency})
                </Label>
                <Input
                  ref={feeRef}
                  id="miles-fee"
                  type="text"
                  inputMode="decimal"
                  value={feeSgd}
                  onChange={(e) => setFeeSgd(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.fee) || undefined}
                  aria-describedby={fieldErrors.fee ? 'miles-fee-err' : undefined}
                  placeholder="27.25"
                  className="tabular-nums"
                />
                <FieldError id="miles-fee-err" message={fieldErrors.fee} />
              </div>
            </div>

            {blockMilesPreview !== null && (
              <p aria-live="polite" className="text-caption tabular-nums" style={muted}>
                1 transfer block = {formatCompactNumber(parsedBlock)} {unitLabel || 'pts'} → {formatMiles(blockMilesPreview)} mi
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-expiry-rule" className="text-label" style={secondary}>
              Expiry rule
            </Label>
            <Input
              id="miles-expiry-rule"
              value={expiryRule}
              onChange={(e) => setExpiryRule(e.target.value)}
              placeholder="e.g. 3 years from end of month earned"
              maxLength={120}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="miles-next-expiry-date" className="text-label" style={secondary}>
                  Next expiry (optional)
                </Label>
                {nextExpiryDate && (
                  <Button
                    type="button"
                    onClick={() => {
                      setNextExpiryDate('');
                      setNextExpiryPoints('');
                      if (fieldErrors.expiryAmt) setFieldErrors((f) => ({ ...f, expiryAmt: '' }));
                    }}
                    className="h-auto min-h-0 px-1 text-caption font-semibold"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    Clear
                  </Button>
                )}
              </div>
              <DatePicker
                id="miles-next-expiry-date"
                value={nextExpiryDate}
                onValueChange={setNextExpiryDate}
                placeholder="No date set"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="miles-next-expiry-pts" className="text-label" style={secondary}>
                Expiring ({kind === 'airline' ? 'mi' : unitLabel || 'pts'})
              </Label>
              <Input
                ref={expiryAmtRef}
                id="miles-next-expiry-pts"
                type="text"
                inputMode="decimal"
                disabled={!nextExpiryDate}
                value={nextExpiryPoints}
                onChange={(e) => {
                  setNextExpiryPoints(e.target.value);
                  if (fieldErrors.expiryAmt) setFieldErrors((f) => ({ ...f, expiryAmt: '' }));
                }}
                aria-invalid={Boolean(fieldErrors.expiryAmt) || undefined}
                aria-describedby={fieldErrors.expiryAmt ? 'miles-expiry-amt-err' : undefined}
                placeholder={nextExpiryDate ? 'Optional' : 'Pick date first'}
                className="tabular-nums"
              />
              <FieldError id="miles-expiry-amt-err" message={fieldErrors.expiryAmt} />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-cards-note" className="text-label" style={secondary}>
            Cards / pooling note (optional)
          </Label>
          <Input
            id="miles-cards-note"
            value={cardsNote}
            onChange={(e) => setCardsNote(e.target.value)}
            placeholder="e.g. WWMC, Altitude"
            maxLength={120}
          />
        </div>

        {submitError && (
          <Alert variant="destructive" className="rounded-2xl px-3.5 py-2.5 text-caption">
            {submitError}
          </Alert>
        )}

        <Button
          type="submit"
          variant="default"
          className={`w-full ${compact ? 'h-11 rounded-xl' : 'min-h-12 rounded-2xl'} text-body font-bold`}
        >
          {saving ? 'Saving…' : editing ? 'Save pool' : 'Add pool'}
        </Button>

        {editing && onDelete && (
          <Button
            type="button"
            variant="destructive-soft"
            onClick={onDelete}
            className={`flex w-full items-center justify-center gap-1.5 ${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} text-label`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete pool
          </Button>
        )}
      </fieldset>
    </form>
  );
}

// --- 2. Balance Check-in Form ---

interface CheckinFormProps {
  pool: EnrichedMilesPool;
  saving: boolean;
  compact?: boolean;
  onSubmit: (payload: { balance: number; date: string; note: string }) => Promise<void>;
  onEditPool: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function CheckinForm({
  pool,
  saving,
  compact = false,
  onSubmit,
  onEditPool,
  onDirtyChange,
}: CheckinFormProps) {
  const initialBalanceStr = formatCompactNumber(pool.balance);
  const [balance, setBalance] = useState(initialBalanceStr);
  const [date, setDate] = useState(localISODate);
  const [note, setNote] = useState('');
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const balanceInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Autofocus & select on desktop so monthly check-in is immediate type/paste + Enter.
    if (compact) {
      const id = requestAnimationFrame(() => {
        balanceInputRef.current?.focus();
        balanceInputRef.current?.select();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [compact, pool.id]);

  useEffect(() => {
    const parsedNow = parseNum(balance);
    const changed =
      balance.trim() !== initialBalanceStr &&
      (!Number.isFinite(parsedNow) || parsedNow !== pool.balance);
    onDirtyChange?.(changed || note.trim().length > 0);
  }, [balance, note, initialBalanceStr, pool.balance, onDirtyChange]);

  const parsed = parseNum(balance);
  const valid = Number.isFinite(parsed) && parsed >= 0;
  const delta = valid ? Math.round((parsed - pool.balance) * 100) / 100 : 0;
  const deltaMiles = valid
    ? toEquivalentMiles(parsed, pool.ratio_points, pool.ratio_miles) - pool.equivalentMiles
    : 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    if (!valid) {
      setBalanceError('Enter zero or a positive balance (commas allowed).');
      balanceInputRef.current?.focus();
      return;
    }
    setBalanceError(null);
    try {
      await onSubmit({ balance: parsed, date, note: note.trim() });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not update balance');
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <fieldset disabled={saving} className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5 rounded-2xl px-3.5 py-2.5" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-caption" style={muted}>Current balance</span>
            <span className="text-body font-semibold tabular-nums">
              {formatCompactNumber(pool.balance)} {pool.unit_label}
            </span>
          </div>
          {pool.expiry_rule && (
            <div className="flex items-baseline justify-between gap-3 border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="shrink-0 text-caption" style={muted}>Expiry rule</span>
              <span className="text-right text-caption text-pretty" style={secondary}>
                {pool.expiry_rule}
              </span>
            </div>
          )}
          {pool.next_expiry_date && (
            <div className="flex items-baseline justify-between gap-3 border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="shrink-0 text-caption" style={muted}>Next expiry</span>
              <span
                className="text-right text-caption font-semibold tabular-nums"
                style={{
                  color:
                    pool.expiryUrgency === 'expired'
                      ? 'var(--negative)'
                      : pool.expiryUrgency === 'soon'
                        ? 'var(--warning)'
                        : 'var(--text-secondary)',
                }}
              >
                {pool.next_expiry_points != null ? `${formatCompactNumber(pool.next_expiry_points)} ${pool.unit_label} · ` : ''}
                {new Date(`${pool.next_expiry_date}T00:00:00`).toLocaleDateString('en-SG', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-checkin-balance" className="text-label" style={secondary}>
            New balance ({pool.unit_label})
          </Label>
          <Input
            ref={balanceInputRef}
            id="miles-checkin-balance"
            type="text"
            inputMode="decimal"
            value={balance}
            onChange={(e) => {
              setBalance(e.target.value);
              if (balanceError) setBalanceError(null);
            }}
            aria-invalid={Boolean(balanceError) || undefined}
            aria-describedby={balanceError ? 'miles-checkin-balance-err' : 'miles-checkin-delta'}
            className="tabular-nums"
          />
          <FieldError id="miles-checkin-balance-err" message={balanceError ?? undefined} />
          {valid && (
            <p
              id="miles-checkin-delta"
              aria-live="polite"
              className="text-caption font-semibold tabular-nums"
              style={{
                color: delta > 0 ? 'var(--positive)' : delta < 0 ? 'var(--negative)' : 'var(--text-muted)',
              }}
            >
              {delta === 0
                ? 'No change — confirms current balance'
                : `${formatSignedPoints(delta, pool.unit_label)}${pool.kind === 'bank_points' ? ` (${deltaMiles >= 0 ? '+' : '−'}${formatMiles(Math.abs(deltaMiles))} mi)` : ''}`}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-checkin-date" className="text-label" style={secondary}>
            Date
          </Label>
          <DatePicker id="miles-checkin-date" value={date} onValueChange={setDate} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-checkin-note" className="text-label" style={secondary}>
            Note (optional)
          </Label>
          <Input
            id="miles-checkin-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Monthly statement check-in"
            maxLength={200}
          />
        </div>

        {submitError && (
          <Alert variant="destructive" className="rounded-2xl px-3.5 py-2.5 text-caption">
            {submitError}
          </Alert>
        )}

        <Button
          type="submit"
          variant="default"
          className={`w-full ${compact ? 'h-11 rounded-xl' : 'min-h-12 rounded-2xl'} text-body font-bold`}
        >
          {saving ? 'Updating…' : 'Update balance'}
        </Button>

        <Button
          type="button"
          variant="secondary"
          onClick={onEditPool}
          className={`w-full ${compact ? 'h-10 rounded-xl' : 'min-h-11 rounded-2xl'} text-label`}
        >
          Edit pool settings
        </Button>
      </fieldset>
    </form>
  );
}

// --- 3. Transfer / Convert Form ---

interface TransferFormProps {
  pools: EnrichedMilesPool[];
  defaultFromId?: string;
  baseCurrency: string;
  saving: boolean;
  compact?: boolean;
  onSubmit: (payload: {
    fromPoolId: string;
    toPoolId: string;
    points: number;
    milesReceived: number;
    date: string;
    fee_sgd: number | null;
    note: string;
  }) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export function TransferForm({
  pools,
  defaultFromId,
  baseCurrency,
  saving,
  compact = false,
  onSubmit,
  onDirtyChange,
}: TransferFormProps) {
  const bankPools = pools.filter((p) => p.kind === 'bank_points');
  const airlinePools = pools.filter((p) => p.kind === 'airline');
  const fromOptions = bankPools.length > 0 && airlinePools.length > 0 ? bankPools : pools;

  const defaultFrom =
    fromOptions.find((p) => p.id === defaultFromId) ??
    fromOptions.find((p) => p.fullBlocks > 0) ??
    fromOptions.find((p) => p.balance > 0) ??
    fromOptions[0];

  const toCandidates = (id: string) =>
    airlinePools.length > 0 && bankPools.some((b) => b.id === id)
      ? airlinePools.filter((p) => p.id !== id)
      : pools.filter((p) => p.id !== id);

  const defaultTo = toCandidates(defaultFrom?.id ?? '')[0];

  const initialPoints =
    defaultFrom && defaultFrom.transfer_block_points > 0 && defaultFrom.balance >= defaultFrom.transfer_block_points
      ? formatCompactNumber(defaultFrom.transfer_block_points)
      : '';
  const initialFee = defaultFrom && defaultFrom.transfer_fee_sgd > 0 ? String(defaultFrom.transfer_fee_sgd) : '';
  const initialDate = localISODate();

  const [fromId, setFromId] = useState(defaultFrom?.id ?? '');
  const [toId, setToId] = useState(defaultTo?.id ?? '');
  const [points, setPoints] = useState(initialPoints);
  const [milesOverride, setMilesOverride] = useState<string | null>(null);
  const [feeSgd, setFeeSgd] = useState(initialFee);
  const [date, setDate] = useState(initialDate);
  const [note, setNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const pointsRef = useRef<HTMLInputElement>(null);
  const milesRef = useRef<HTMLInputElement>(null);
  const feeRef = useRef<HTMLInputElement>(null);

  const [initialSnapshot] = useState(() =>
    JSON.stringify([defaultFrom?.id ?? '', defaultTo?.id ?? '', initialPoints, null, initialFee, initialDate, '']),
  );

  useEffect(() => {
    const current = JSON.stringify([fromId, toId, points, milesOverride, feeSgd, date, note]);
    onDirtyChange?.(current !== initialSnapshot);
  }, [fromId, toId, points, milesOverride, feeSgd, date, note, initialSnapshot, onDirtyChange]);

  const fromPool = pools.find((p) => p.id === fromId) ?? null;
  const toPool = pools.find((p) => p.id === toId) ?? null;
  const toOptions = toCandidates(fromId);

  const parsedPoints = parseNum(points);
  const computedMiles =
    fromPool && Number.isFinite(parsedPoints) && parsedPoints > 0
      ? toEquivalentMiles(parsedPoints, fromPool.ratio_points, fromPool.ratio_miles)
      : 0;
  const displayedMiles = milesOverride !== null ? milesOverride : computedMiles > 0 ? formatMiles(computedMiles) : '';
  const parsedMiles = parseNum(displayedMiles);

  const targetDeltaPreview =
    toPool && Number.isFinite(parsedMiles) && parsedMiles > 0
      ? toPool.kind === 'airline' && toPool.ratio_points === 1 && toPool.ratio_miles === 1
        ? Math.round(parsedMiles)
        : fromEquivalentMiles(Math.round(parsedMiles), toPool.ratio_points, toPool.ratio_miles)
      : 0;

  function handleFromChange(nextId: string) {
    setFromId(nextId);
    setMilesOverride(null);
    setFieldErrors({});
    setSubmitError(null);
    const nextTargets = toCandidates(nextId);
    if (!nextTargets.some((t) => t.id === toId)) {
      setToId(nextTargets[0]?.id ?? '');
    }
    const nextFrom = pools.find((p) => p.id === nextId);
    if (nextFrom) {
      setFeeSgd(nextFrom.transfer_fee_sgd > 0 ? String(nextFrom.transfer_fee_sgd) : '');
      if (nextFrom.transfer_block_points > 0 && nextFrom.balance >= nextFrom.transfer_block_points) {
        setPoints(formatCompactNumber(nextFrom.transfer_block_points));
      } else {
        setPoints('');
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const errors: Record<string, string> = {};
    if (!fromPool || !toPool || fromPool.id === toPool.id) {
      setSubmitError('Choose two different pools.');
      return;
    }
    if (!Number.isFinite(parsedPoints) || parsedPoints <= 0) {
      errors.points = 'Enter points to convert.';
    } else if (parsedPoints > fromPool.balance + 1e-9) {
      errors.points = `Only ${formatCompactNumber(fromPool.balance)} ${fromPool.unit_label} available in ${fromPool.name}.`;
    }
    if (!Number.isFinite(parsedMiles) || parsedMiles <= 0) {
      errors.miles = 'Converted miles must be greater than zero.';
    }
    const fee = feeSgd.trim() === '' ? null : parseNum(feeSgd);
    if (fee !== null && (!Number.isFinite(fee) || fee < 0)) {
      errors.fee = 'Transfer fee must be zero or more.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      if (errors.points) pointsRef.current?.focus();
      else if (errors.miles) milesRef.current?.focus();
      else if (errors.fee) feeRef.current?.focus();
      return;
    }

    setFieldErrors({});
    try {
      await onSubmit({
        fromPoolId: fromPool.id,
        toPoolId: toPool.id,
        points: parsedPoints,
        milesReceived: Math.round(parsedMiles),
        date,
        fee_sgd: fee,
        note: note.trim(),
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not record conversion');
    }
  }

  const chipHeight = compact ? 'h-9 min-h-0' : 'min-h-11';

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <fieldset disabled={saving} className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-transfer-from" className="text-label" style={secondary}>
            From
          </Label>
          <Select
            id="miles-transfer-from"
            value={fromId}
            options={fromOptions.map((p) => ({
              value: p.id,
              label: `${p.name} (${formatCompactNumber(p.balance)} ${p.unit_label})`,
            }))}
            onValueChange={handleFromChange}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-transfer-to" className="text-label" style={secondary}>
            To
          </Label>
          <Select
            id="miles-transfer-to"
            value={toId}
            options={toOptions.map((p) => ({
              value: p.id,
              label: `${p.name} (${formatCompactNumber(p.balance)} ${p.unit_label})`,
            }))}
            onValueChange={(v) => {
              setToId(v);
              setSubmitError(null);
            }}
          />
        </div>

        {fromPool && fromPool.transfer_block_points > 0 && fromPool.fullBlocks >= 2 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Transfer block shortcuts">
            {[1, 2, fromPool.fullBlocks]
              .filter((n, idx, arr) => n > 0 && n <= fromPool.fullBlocks && arr.indexOf(n) === idx)
              .map((blocks) => {
                const pts = blocks * fromPool.transfer_block_points;
                const mi = blocks * fromPool.blockMiles;
                const selected = parsedPoints === pts && milesOverride === null;
                return (
                  <Button
                    key={blocks}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setPoints(formatCompactNumber(pts));
                      setMilesOverride(null);
                      setFieldErrors({});
                    }}
                    className={`${chipHeight} rounded-full px-3 text-caption font-semibold tabular-nums transition`}
                    style={chipStyle(selected)}
                  >
                    {blocks === fromPool.fullBlocks && blocks > 2 ? `Max (${blocks})` : `${blocks} ${blocks === 1 ? 'block' : 'blocks'}`} · {formatMiles(mi)} mi
                  </Button>
                );
              })}
          </div>
        )}

        {fromPool && fromPool.transfer_block_points > 0 && fromPool.fullBlocks === 0 && (
          <p className="text-caption tabular-nums" style={muted}>
            Needs {formatCompactNumber(fromPool.pointsToNextBlock)} more {fromPool.unit_label} for a full {formatMiles(fromPool.blockMiles)} mi block.
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-transfer-pts" className="text-label" style={secondary}>
              Points ({fromPool?.unit_label ?? 'pts'})
            </Label>
            <Input
              ref={pointsRef}
              id="miles-transfer-pts"
              type="text"
              inputMode="decimal"
              value={points}
              onChange={(e) => {
                setPoints(e.target.value);
                setMilesOverride(null);
                if (fieldErrors.points) setFieldErrors((f) => ({ ...f, points: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.points) || undefined}
              aria-describedby={fieldErrors.points ? 'miles-transfer-pts-err' : undefined}
              placeholder="5,000"
              className="tabular-nums"
            />
            <FieldError id="miles-transfer-pts-err" message={fieldErrors.points} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-transfer-mi" className="text-label" style={secondary}>
              Miles received
            </Label>
            <Input
              ref={milesRef}
              id="miles-transfer-mi"
              type="text"
              inputMode="numeric"
              value={displayedMiles}
              onChange={(e) => {
                setMilesOverride(e.target.value);
                if (fieldErrors.miles) setFieldErrors((f) => ({ ...f, miles: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.miles) || undefined}
              aria-describedby={fieldErrors.miles ? 'miles-transfer-mi-err' : undefined}
              placeholder="10,000"
              className="tabular-nums"
            />
            <FieldError id="miles-transfer-mi-err" message={fieldErrors.miles} />
          </div>
        </div>

        {fromPool && toPool && Number.isFinite(parsedPoints) && parsedPoints > 0 && targetDeltaPreview > 0 && (
          <div
            aria-live="polite"
            className="rounded-2xl px-3.5 py-2.5 text-caption tabular-nums"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            <div>
              {fromPool.name}: {formatCompactNumber(Math.max(0, fromPool.balance - parsedPoints))} {fromPool.unit_label} left
            </div>
            <div className="mt-0.5">
              {toPool.name}: {formatCompactNumber(toPool.balance + targetDeltaPreview)} {toPool.unit_label} after
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-transfer-date" className="text-label" style={secondary}>
              Date
            </Label>
            <DatePicker id="miles-transfer-date" value={date} onValueChange={setDate} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-transfer-fee" className="text-label" style={secondary}>
              Fee ({baseCurrency})
            </Label>
            <Input
              ref={feeRef}
              id="miles-transfer-fee"
              type="text"
              inputMode="decimal"
              value={feeSgd}
              onChange={(e) => {
                setFeeSgd(e.target.value);
                if (fieldErrors.fee) setFieldErrors((f) => ({ ...f, fee: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.fee) || undefined}
              aria-describedby={fieldErrors.fee ? 'miles-transfer-fee-err' : undefined}
              placeholder="Optional"
              className="tabular-nums"
            />
            <FieldError id="miles-transfer-fee-err" message={fieldErrors.fee} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-transfer-note" className="text-label" style={secondary}>
            Note (optional)
          </Label>
          <Input
            id="miles-transfer-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Standard 10k transfer"
            maxLength={200}
          />
        </div>

        {submitError && (
          <Alert variant="destructive" className="rounded-2xl px-3.5 py-2.5 text-caption">
            {submitError}
          </Alert>
        )}

        <Button
          type="submit"
          variant="default"
          className={`w-full ${compact ? 'h-11 rounded-xl' : 'min-h-12 rounded-2xl'} text-body font-bold`}
        >
          {saving ? 'Converting…' : 'Convert points'}
        </Button>
      </fieldset>
    </form>
  );
}

// --- 4. Redemption Form ---

interface RedeemFormProps {
  pools: EnrichedMilesPool[];
  defaultPoolId?: string;
  baseCurrency: string;
  saving: boolean;
  compact?: boolean;
  onSubmit: (payload: {
    poolId: string;
    points: number;
    date: string;
    fee_sgd: number | null;
    note: string;
  }) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export function RedeemForm({
  pools,
  defaultPoolId,
  baseCurrency,
  saving,
  compact = false,
  onSubmit,
  onDirtyChange,
}: RedeemFormProps) {
  const defaultPool =
    pools.find((p) => p.id === defaultPoolId) ??
    pools.find((p) => p.kind === 'airline' && p.balance > 0) ??
    pools.find((p) => p.balance > 0) ??
    pools[0];

  const [poolId, setPoolId] = useState(defaultPool?.id ?? '');
  const [points, setPoints] = useState('');
  const [date, setDate] = useState(localISODate);
  const [feeSgd, setFeeSgd] = useState('');
  const [note, setNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const amountRef = useRef<HTMLInputElement>(null);
  const feeRef = useRef<HTMLInputElement>(null);

  const pool = pools.find((p) => p.id === poolId) ?? null;

  useEffect(() => {
    onDirtyChange?.(points.trim().length > 0 || note.trim().length > 0 || feeSgd.trim().length > 0);
  }, [points, note, feeSgd, onDirtyChange]);

  const parsedPoints = parseNum(points);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const errors: Record<string, string> = {};
    if (!pool) {
      setSubmitError('Choose a pool.');
      return;
    }
    if (!Number.isFinite(parsedPoints) || parsedPoints <= 0) {
      errors.points = 'Enter an amount to redeem.';
    } else if (parsedPoints > pool.balance + 1e-9) {
      errors.points = `Only ${formatCompactNumber(pool.balance)} ${pool.unit_label} available in ${pool.name}.`;
    }
    const fee = feeSgd.trim() === '' ? null : parseNum(feeSgd);
    if (fee !== null && (!Number.isFinite(fee) || fee < 0)) {
      errors.fee = 'Taxes / fees must be zero or more.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      if (errors.points) amountRef.current?.focus();
      else if (errors.fee) feeRef.current?.focus();
      return;
    }

    setFieldErrors({});
    try {
      await onSubmit({
        poolId: pool.id,
        points: parsedPoints,
        date,
        fee_sgd: fee,
        note: note.trim(),
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not log redemption');
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <fieldset disabled={saving} className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-redeem-pool" className="text-label" style={secondary}>
            Pool
          </Label>
          <Select
            id="miles-redeem-pool"
            value={poolId}
            options={pools.map((p) => ({
              value: p.id,
              label: `${p.name} (${formatCompactNumber(p.balance)} ${p.unit_label})`,
            }))}
            onValueChange={(v) => {
              setPoolId(v);
              setFieldErrors({});
              setSubmitError(null);
            }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-redeem-amount" className="text-label" style={secondary}>
            Amount redeemed ({pool?.unit_label ?? 'miles'})
          </Label>
          <Input
            ref={amountRef}
            id="miles-redeem-amount"
            type="text"
            inputMode="decimal"
            value={points}
            onChange={(e) => {
              setPoints(e.target.value);
              if (fieldErrors.points) setFieldErrors((f) => ({ ...f, points: '' }));
            }}
            aria-invalid={Boolean(fieldErrors.points) || undefined}
            aria-describedby={fieldErrors.points ? 'miles-redeem-amount-err' : 'miles-redeem-remaining'}
            placeholder="52,000"
            className="tabular-nums"
          />
          <FieldError id="miles-redeem-amount-err" message={fieldErrors.points} />
          {pool && Number.isFinite(parsedPoints) && parsedPoints > 0 && parsedPoints <= pool.balance && (
            <p id="miles-redeem-remaining" aria-live="polite" className="text-caption tabular-nums" style={muted}>
              Remaining: {formatCompactNumber(pool.balance - parsedPoints)} {pool.unit_label}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-redeem-date" className="text-label" style={secondary}>
              Date
            </Label>
            <DatePicker id="miles-redeem-date" value={date} onValueChange={setDate} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="miles-redeem-fee" className="text-label" style={secondary}>
              Taxes / fees ({baseCurrency})
            </Label>
            <Input
              ref={feeRef}
              id="miles-redeem-fee"
              type="text"
              inputMode="decimal"
              value={feeSgd}
              onChange={(e) => {
                setFeeSgd(e.target.value);
                if (fieldErrors.fee) setFieldErrors((f) => ({ ...f, fee: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.fee) || undefined}
              aria-describedby={fieldErrors.fee ? 'miles-redeem-fee-err' : undefined}
              placeholder="Optional"
              className="tabular-nums"
            />
            <FieldError id="miles-redeem-fee-err" message={fieldErrors.fee} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="miles-redeem-note" className="text-label" style={secondary}>
            Trip or item (optional)
          </Label>
          <Input
            id="miles-redeem-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. SIN–TYO Saver"
            maxLength={200}
          />
        </div>

        {submitError && (
          <Alert variant="destructive" className="rounded-2xl px-3.5 py-2.5 text-caption">
            {submitError}
          </Alert>
        )}

        <Button
          type="submit"
          variant="default"
          className={`w-full ${compact ? 'h-11 rounded-xl' : 'min-h-12 rounded-2xl'} text-body font-bold`}
        >
          {saving ? 'Saving…' : 'Log redemption'}
        </Button>
      </fieldset>
    </form>
  );
}
