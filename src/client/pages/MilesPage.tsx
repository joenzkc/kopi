import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Clock,
  Pencil,
  Plane,
  Plus,
  Ticket,
  Trash2,
} from 'lucide-react';
import type { EnrichedMilesEntry, EnrichedMilesPool, MilesPresetId, MilesResponse } from '@shared/types';
import {
  formatCompactNumber,
  formatMiles,
  formatSignedPoints,
  MILES_PRESETS,
} from '@shared/miles';
import { apiFetch } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { HIDDEN_VALUE, useFinancialValues } from '../lib/valueVisibility';
import { ConfirmDialog, Sheet } from '../components/Sheet';
import { SwipeRow } from '../components/SwipeRow';
import { Tile } from '../components/Tile';
import { MilesSummaryPanel } from '../components/miles/MilesSummaryPanel';
import { CheckinForm, PoolForm, RedeemForm, TransferForm, type PoolFormValues } from '../components/miles/MilesForms';
import { Alert } from '@client/components/ui/alert';
import { Badge } from '@client/components/ui/badge';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { Skeleton } from '@client/components/ui/skeleton';

interface MilesPageProps {
  baseCurrency: string;
  refreshTrigger: number;
  dataVersion: number;
  onChanged: (message: string) => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

type ActivePanel =
  | { type: 'add_pool'; preset?: MilesPresetId }
  | { type: 'edit_pool'; poolId: string }
  | { type: 'checkin'; poolId: string }
  | { type: 'transfer'; fromPoolId?: string }
  | { type: 'redeem'; poolId?: string }
  | { type: 'entry_detail'; rowId: string }
  | null;

interface ActivityRow {
  id: string;
  deleteEntryId: string;
  date: string;
  dateLabel: string;
  kindLabel: string;
  title: string;
  subtitle: string;
  primaryText: string;
  secondaryText?: string;
  feeText?: string;
  noteText?: string;
  tone: 'positive' | 'negative' | 'outflow' | 'neutral';
  tileKey: string;
  tileLabel: string;
  isTransfer: boolean;
  deletePrompt: string;
}

const muted = { color: 'var(--text-muted)' };
const secondary = { color: 'var(--text-secondary)' };

function shortDate(iso: string): string {
  const parsed = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });
}

function unitShort(unitLabel: string, kind: 'airline' | 'bank_points'): string {
  if (kind === 'airline' && unitLabel.toLowerCase() === 'miles') return 'mi';
  return unitLabel;
}

function buildActivityRows(
  entries: EnrichedMilesEntry[],
  valuesHidden: boolean,
  baseCurrency: string,
  formatMoney: (n: number, c?: string) => string,
): ActivityRow[] {
  const rows: ActivityRow[] = [];
  const seenTransfers = new Set<string>();
  const byTransfer = new Map<string, { out?: EnrichedMilesEntry; in?: EnrichedMilesEntry }>();

  for (const e of entries) {
    if (e.transfer_group_id) {
      const bucket = byTransfer.get(e.transfer_group_id) ?? {};
      if (e.kind === 'transfer_out') bucket.out = e;
      if (e.kind === 'transfer_in') bucket.in = e;
      byTransfer.set(e.transfer_group_id, bucket);
    }
  }

  for (const e of entries) {
    if (e.transfer_group_id) {
      if (seenTransfers.has(e.transfer_group_id)) continue;
      seenTransfers.add(e.transfer_group_id);
      const pair = byTransfer.get(e.transfer_group_id);
      const out = pair?.out;
      const inc = pair?.in;
      const fromName = out?.poolName ?? inc?.counterparty_pool_name ?? 'Points';
      const toName = inc?.poolName ?? out?.counterparty_pool_name ?? 'Miles';
      const date = out?.entry_date ?? inc?.entry_date ?? e.entry_date;
      const dateLabel = shortDate(date);
      const note = out?.note || inc?.note || '';
      const fee = out?.fee_sgd ?? inc?.fee_sgd ?? null;
      const feeText = fee && fee > 0 ? formatMoney(fee, baseCurrency) : undefined;
      const subtitleParts = [
        note || null,
        dateLabel,
        feeText ? `Fee ${feeText}` : null,
      ].filter(Boolean);

      const inUnit = inc ? unitShort(inc.poolUnitLabel, inc.poolKind) : 'mi';
      const outUnit = out ? unitShort(out.poolUnitLabel, out.poolKind) : 'pts';

      rows.push({
        id: e.transfer_group_id,
        deleteEntryId: out?.id ?? inc?.id ?? e.id,
        date,
        dateLabel,
        kindLabel: 'Conversion',
        title: `${fromName} → ${toName}`,
        subtitle: subtitleParts.join(' · '),
        primaryText: valuesHidden
          ? HIDDEN_VALUE
          : inc
            ? `+${formatCompactNumber(inc.delta_points)} ${inUnit}`
            : `+${formatMiles(Math.abs(out?.equivalent_miles ?? 0))} mi`,
        secondaryText:
          !valuesHidden && out
            ? `−${formatCompactNumber(Math.abs(out.delta_points))} ${outUnit}`
            : undefined,
        feeText,
        noteText: note || undefined,
        tone: 'positive',
        tileKey: `${fromName}-${toName}`,
        tileLabel: toName,
        isTransfer: true,
        deletePrompt: `Remove this conversion (${fromName} → ${toName}) and reverse both pool balances?`,
      });
      continue;
    }

    const kindLabel =
      e.kind === 'opening'
        ? 'Starting balance'
        : e.kind === 'checkin'
          ? 'Balance check-in'
          : e.kind === 'redeem'
            ? 'Redemption'
            : 'Earned';

    const dateLabel = shortDate(e.entry_date);
    const note = e.note && e.note !== 'Starting balance' ? e.note : '';
    const feeText = e.fee_sgd && e.fee_sgd > 0 ? formatMoney(e.fee_sgd, baseCurrency) : undefined;

    // Lead with the user's trip/note so mobile never clips what matters most.
    const subtitleParts = [
      note || kindLabel,
      dateLabel,
      feeText ? `Fee ${feeText}` : null,
    ].filter(Boolean);

    const tone: ActivityRow['tone'] =
      e.kind === 'redeem'
        ? 'outflow'
        : e.delta_points < 0
          ? 'negative'
          : e.delta_points > 0
            ? 'positive'
            : 'neutral';

    const unit = unitShort(e.poolUnitLabel, e.poolKind);

    rows.push({
      id: e.id,
      deleteEntryId: e.id,
      date: e.entry_date,
      dateLabel,
      kindLabel,
      title: e.poolName,
      subtitle: subtitleParts.join(' · '),
      primaryText: valuesHidden
        ? HIDDEN_VALUE
        : e.delta_points === 0
          ? `Confirmed ${formatCompactNumber(e.balance_after)} ${unit}`
          : formatSignedPoints(e.delta_points, unit),
      secondaryText:
        !valuesHidden && e.delta_points !== 0 && e.poolKind === 'bank_points' && e.equivalent_miles !== 0
          ? `${e.equivalent_miles > 0 ? '+' : '−'}${formatMiles(Math.abs(e.equivalent_miles))} mi`
          : undefined,
      feeText,
      noteText: note || undefined,
      tone,
      tileKey: e.poolName,
      tileLabel: e.poolName,
      isTransfer: false,
      deletePrompt: `Remove this ${kindLabel.toLowerCase()} for ${e.poolName}? Its pool balance will be adjusted by the reversed amount.`,
    });
  }

  return rows;
}

export function MilesPage({ baseCurrency, refreshTrigger, dataVersion, onChanged, onToast }: MilesPageProps) {
  const { valuesHidden, formatMoney } = useFinancialValues();
  const wide = useMediaQuery(WIDE_QUERY);

  const [data, setData] = useState<MilesResponse | null>(() => peekLaunchCache<MilesResponse>('/api/miles')?.data ?? null);
  const [loading, setLoading] = useState(() => !peekLaunchCache<MilesResponse>('/api/miles'));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seedingPresets, setSeedingPresets] = useState(false);

  const [panel, setPanel] = useState<ActivePanel>(null);
  const [panelDirty, setPanelDirty] = useState(false);
  const [deletePoolCandidate, setDeletePoolCandidate] = useState<EnrichedMilesPool | null>(null);
  const [deleteEntryCandidate, setDeleteEntryCandidate] = useState<ActivityRow | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<MilesResponse>('/api/miles');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load miles');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshTrigger, dataVersion]);

  const pools = data?.pools ?? [];
  const summary = data?.summary ?? null;
  const entries = data?.entries ?? [];

  const airlinePools = useMemo(() => pools.filter((p) => p.kind === 'airline'), [pools]);
  const primaryAirlineName = airlinePools.length === 1 ? airlinePools[0].name : null;

  const nextDefaultPreset = useMemo<MilesPresetId>(() => {
    const existingPresets = new Set(pools.map((p) => p.preset));
    const missing = MILES_PRESETS.find((preset) => !existingPresets.has(preset.id));
    return missing ? missing.id : 'custom';
  }, [pools]);

  const canTransfer = pools.length >= 2 && pools.some((p) => p.balance > 0);
  const canRedeem = pools.some((p) => p.balance > 0);

  const activityRows = useMemo(
    () => buildActivityRows(entries, valuesHidden, baseCurrency, formatMoney),
    [entries, valuesHidden, baseCurrency, formatMoney],
  );

  const openPanel = useCallback((next: ActivePanel) => {
    setPanelDirty(false);
    setPanel(next);
  }, []);

  const closePanel = useCallback(() => {
    if (saving) return;
    setPanelDirty(false);
    setPanel(null);
  }, [saving]);

  async function handleSavePool(values: PoolFormValues) {
    setSaving(true);
    try {
      const isEdit = panel?.type === 'edit_pool';
      const res = isEdit
        ? await apiFetch<MilesResponse & { ok: boolean }>(`/api/miles/pools/${panel.poolId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: values.name,
              unit_label: values.unit_label,
              ratio_points: values.ratio_points,
              ratio_miles: values.ratio_miles,
              transfer_block_points: values.transfer_block_points,
              transfer_fee_sgd: values.transfer_fee_sgd,
              cards_note: values.cards_note,
              expiry_rule: values.expiry_rule,
              next_expiry_date: values.next_expiry_date,
              next_expiry_points: values.next_expiry_points,
            }),
          })
        : await apiFetch<MilesResponse & { ok: boolean }>('/api/miles/pools', {
            method: 'POST',
            body: JSON.stringify(values),
          });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setPanelDirty(false);
      setPanel(null);
      onChanged(isEdit ? 'Pool updated' : `${values.name} added`);
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickAddAllPresets() {
    setSeedingPresets(true);
    try {
      let latest: MilesResponse | null = null;
      for (const preset of MILES_PRESETS) {
        const res = await apiFetch<MilesResponse & { ok: boolean }>('/api/miles/pools', {
          method: 'POST',
          body: JSON.stringify({
            name: preset.name,
            preset: preset.id,
            kind: preset.kind,
            unit_label: preset.unitLabel,
            ratio_points: preset.ratioPoints,
            ratio_miles: preset.ratioMiles,
            transfer_block_points: preset.transferBlockPoints,
            transfer_fee_sgd: preset.transferFeeSgd,
            cards_note: preset.defaultCardsNote,
            expiry_rule: preset.expiryRule,
            balance: 0,
          }),
        });
        latest = { pools: res.pools, summary: res.summary, entries: res.entries };
      }
      if (latest) setData(latest);
      onChanged('Added KrisFlyer, Citi, DBS, and UOB pools');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not add starter pools', 'error');
      void load();
    } finally {
      setSeedingPresets(false);
    }
  }

  async function handleCheckin(poolId: string, payload: { balance: number; date: string; note: string }) {
    setSaving(true);
    try {
      const res = await apiFetch<MilesResponse & { ok: boolean }>(`/api/miles/pools/${poolId}/checkin`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setPanelDirty(false);
      setPanel(null);
      onChanged('Balance updated');
    } finally {
      setSaving(false);
    }
  }

  async function handleTransfer(payload: {
    fromPoolId: string;
    toPoolId: string;
    points: number;
    milesReceived: number;
    date: string;
    fee_sgd: number | null;
    note: string;
  }) {
    setSaving(true);
    try {
      const res = await apiFetch<MilesResponse & { ok: boolean; milesReceived: number }>('/api/miles/transfer', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setPanelDirty(false);
      setPanel(null);
      onChanged(`Converted ${formatMiles(res.milesReceived)} mi`);
    } finally {
      setSaving(false);
    }
  }

  async function handleRedeem(payload: {
    poolId: string;
    points: number;
    date: string;
    fee_sgd: number | null;
    note: string;
  }) {
    setSaving(true);
    try {
      const res = await apiFetch<MilesResponse & { ok: boolean }>(`/api/miles/pools/${payload.poolId}/redeem`, {
        method: 'POST',
        body: JSON.stringify({
          points: payload.points,
          date: payload.date,
          fee_sgd: payload.fee_sgd,
          note: payload.note,
        }),
      });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setPanelDirty(false);
      setPanel(null);
      onChanged('Redemption logged');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeletePool(pool: EnrichedMilesPool) {
    setSaving(true);
    try {
      const res = await apiFetch<MilesResponse & { ok: boolean }>(`/api/miles/pools/${pool.id}`, { method: 'DELETE' });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setDeletePoolCandidate(null);
      setPanel(null);
      onChanged(`${pool.name} deleted`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete pool', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteEntry(row: ActivityRow) {
    setSaving(true);
    try {
      const res = await apiFetch<MilesResponse & { ok: boolean }>(`/api/miles/entries/${row.deleteEntryId}`, { method: 'DELETE' });
      setData({ pools: res.pools, summary: res.summary, entries: res.entries });
      setDeleteEntryCandidate(null);
      if (panel?.type === 'entry_detail' && panel.rowId === row.id) setPanel(null);
      onChanged('Entry removed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove entry', 'error');
    } finally {
      setSaving(false);
    }
  }

  const activePool =
    panel && (panel.type === 'checkin' || panel.type === 'edit_pool')
      ? pools.find((p) => p.id === panel.poolId) ?? null
      : null;

  const activeEntry =
    panel?.type === 'entry_detail'
      ? activityRows.find((r) => r.id === panel.rowId) ?? null
      : null;

  const panelTitle =
    panel?.type === 'add_pool'
      ? 'Add miles pool'
      : panel?.type === 'edit_pool'
        ? `Edit ${activePool?.name ?? 'pool'}`
        : panel?.type === 'checkin'
          ? `Check in · ${activePool?.name ?? 'Pool'}`
          : panel?.type === 'transfer'
            ? 'Convert points'
            : panel?.type === 'redeem'
              ? 'Log redemption'
              : panel?.type === 'entry_detail'
                ? activeEntry?.kindLabel ?? 'Activity details'
                : '';

  const panelContent = panel && (
    <>
      {panel.type === 'add_pool' && (
        <PoolForm
          key={`add-${panel.preset ?? nextDefaultPreset}`}
          editing={null}
          initialPreset={panel.preset ?? nextDefaultPreset}
          baseCurrency={baseCurrency}
          saving={saving}
          compact={wide}
          onSubmit={handleSavePool}
          onDirtyChange={setPanelDirty}
        />
      )}
      {panel.type === 'edit_pool' && activePool && (
        <PoolForm
          key={`edit-${activePool.id}`}
          editing={activePool}
          baseCurrency={baseCurrency}
          saving={saving}
          compact={wide}
          onSubmit={handleSavePool}
          onDelete={() => setDeletePoolCandidate(activePool)}
          onDirtyChange={setPanelDirty}
        />
      )}
      {panel.type === 'checkin' && activePool && (
        <CheckinForm
          key={`checkin-${activePool.id}-${activePool.updated_at}`}
          pool={activePool}
          saving={saving}
          compact={wide}
          onSubmit={(payload) => handleCheckin(activePool.id, payload)}
          onEditPool={() => openPanel({ type: 'edit_pool', poolId: activePool.id })}
          onDirtyChange={setPanelDirty}
        />
      )}
      {panel.type === 'transfer' && (
        <TransferForm
          key={`transfer-${panel.fromPoolId ?? 'default'}`}
          pools={pools}
          defaultFromId={panel.fromPoolId}
          baseCurrency={baseCurrency}
          saving={saving}
          compact={wide}
          onSubmit={handleTransfer}
          onDirtyChange={setPanelDirty}
        />
      )}
      {panel.type === 'redeem' && (
        <RedeemForm
          key={`redeem-${panel.poolId ?? 'default'}`}
          pools={pools}
          defaultPoolId={panel.poolId}
          baseCurrency={baseCurrency}
          saving={saving}
          compact={wide}
          onSubmit={handleRedeem}
          onDirtyChange={setPanelDirty}
        />
      )}
      {panel.type === 'entry_detail' && activeEntry && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Tile colorKey={activeEntry.tileKey} label={activeEntry.tileLabel} transfer={activeEntry.isTransfer} size={40} />
            <div className="min-w-0">
              <div className="text-heading">{activeEntry.title}</div>
              <div className="text-caption tabular-nums" style={muted}>{activeEntry.dateLabel}</div>
            </div>
          </div>

          <dl className="flex flex-col">
            <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <dt className="text-body" style={muted}>Amount</dt>
              <dd
                className="text-body font-semibold tabular-nums"
                style={{
                  color:
                    activeEntry.tone === 'positive'
                      ? 'var(--positive)'
                      : activeEntry.tone === 'negative'
                        ? 'var(--negative)'
                        : 'var(--text-primary)',
                }}
              >
                {activeEntry.primaryText}
              </dd>
            </div>
            {activeEntry.secondaryText && (
              <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <dt className="text-body" style={muted}>{activeEntry.isTransfer ? 'Converted from' : 'Miles equivalent'}</dt>
                <dd className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {activeEntry.secondaryText}
                </dd>
              </div>
            )}
            {activeEntry.feeText && (
              <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <dt className="text-body" style={muted}>Fee / taxes</dt>
                <dd className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {activeEntry.feeText}
                </dd>
              </div>
            )}
            {activeEntry.noteText && (
              <div className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <dt className="text-body" style={muted}>Note</dt>
                <dd className="text-right text-body text-pretty" style={{ color: 'var(--text-primary)' }}>
                  {activeEntry.noteText}
                </dd>
              </div>
            )}
          </dl>

          <Button
            type="button"
            variant="destructive-soft"
            onClick={() => setDeleteEntryCandidate(activeEntry)}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl text-label"
          >
            <Trash2 className="h-4 w-4" />
            Remove entry
          </Button>
        </div>
      )}
    </>
  );

  if (loading && !data) {
    return (
      <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_24rem] items-start gap-8' : 'flex flex-col gap-5'} aria-busy="true">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-12 rounded-2xl" />
          <Skeleton className="h-64 rounded-3xl" />
        </div>
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    );
  }

  const showDesktopRail = wide && (pools.length > 0 || panel !== null);

  return (
    <div className={showDesktopRail ? 'grid grid-cols-[minmax(0,1fr)_24rem] items-start gap-8' : 'flex flex-col gap-6'}>
      <div className="flex min-w-0 flex-col gap-6">
        {error && (
          <Alert variant="destructive" className="flex items-center justify-between gap-3 rounded-3xl p-4 text-body">
            <span>{error}</span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void load()}
              className="min-h-11 shrink-0 rounded-xl px-4 text-label"
            >
              Retry
            </Button>
          </Alert>
        )}

        {!wide && pools.length > 0 && (
          <MilesSummaryPanel
            summary={summary}
            primaryAirlineName={primaryAirlineName}
            canTransfer={canTransfer}
            canRedeem={canRedeem}
            onAddPool={() => openPanel({ type: 'add_pool', preset: nextDefaultPreset })}
            onTransfer={() => openPanel({ type: 'transfer' })}
            onRedeem={() => openPanel({ type: 'redeem' })}
          />
        )}

        {pools.length === 0 ? (
          <Card as="section" variant="flat" className="flex max-w-2xl flex-col gap-5 rounded-3xl p-6">
            <div className="flex items-start gap-3">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              >
                <Plane className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-heading">Set up your miles pools</h2>
                <p className="mt-1 text-body text-pretty" style={muted}>
                  Track KrisFlyer miles alongside Citi, DBS, and UOB reward points. Update balances when you check your apps, then log conversions and redemptions here.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="default"
                disabled={seedingPresets}
                onClick={() => void handleQuickAddAllPresets()}
                className="flex min-h-11 items-center gap-2 rounded-2xl px-4 text-label"
              >
                <Plus className="h-4 w-4" />
                {seedingPresets ? 'Adding pools…' : 'Add all 4 starter pools'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={seedingPresets}
                onClick={() => openPanel({ type: 'add_pool', preset: 'custom' })}
                className="flex min-h-11 items-center gap-2 rounded-2xl px-4 text-label"
              >
                Add custom pool
              </Button>
            </div>

            <div className="divider-list flex flex-col border-t pt-1" style={{ borderColor: 'var(--border-subtle)' }}>
              {MILES_PRESETS.map((preset) => (
                <div
                  key={preset.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <Tile colorKey={preset.name} label={preset.name} size={36} />
                    <div className="min-w-0">
                      <div className="text-body font-semibold">{preset.name}</div>
                      <div className="text-caption text-pretty" style={muted}>{preset.helper}</div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={seedingPresets}
                    onClick={() => openPanel({ type: 'add_pool', preset: preset.id })}
                    className="min-h-11 shrink-0 rounded-xl px-4 text-label"
                  >
                    Add
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        ) : (
          <>
            {wide && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!canTransfer}
                  onClick={() => openPanel({ type: 'transfer' })}
                  className="flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-label"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" style={{ color: 'var(--accent-text)' }} />
                  Convert
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!canRedeem}
                  onClick={() => openPanel({ type: 'redeem' })}
                  className="flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-label"
                >
                  <Ticket className="h-3.5 w-3.5" style={{ color: 'var(--accent-text)' }} />
                  Redeem
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => openPanel({ type: 'add_pool', preset: nextDefaultPreset })}
                  className="flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-label"
                >
                  <Plus className="h-4 w-4" />
                  Add pool
                </Button>
              </div>
            )}

            <section className="flex flex-col gap-3" aria-label="Miles pools">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-heading">Pools</h2>
                <span className="text-caption tabular-nums" style={muted}>
                  {wide ? 'Click any pool to check in' : 'Tap any pool to check in'}
                </span>
              </div>
              <Card variant="flat" className="divider-list overflow-hidden rounded-3xl">
                {pools.map((pool) => {
                  const selected =
                    wide &&
                    panel !== null &&
                    (panel.type === 'checkin' || panel.type === 'edit_pool') &&
                    panel.poolId === pool.id;

                  const subTone = selected ? secondary : muted;

                  const blockHint =
                    pool.kind === 'bank_points' && pool.transfer_block_points > 0
                      ? pool.fullBlocks > 0
                        ? wide
                          ? `${valuesHidden ? HIDDEN_VALUE : formatMiles(pool.usableMiles)} mi ready · ${valuesHidden ? HIDDEN_VALUE : formatCompactNumber(pool.pointsToNextBlock)} ${pool.unit_label} to next`
                          : `${valuesHidden ? HIDDEN_VALUE : formatMiles(pool.usableMiles)} mi ready`
                        : `${valuesHidden ? HIDDEN_VALUE : formatCompactNumber(pool.pointsToNextBlock)} ${pool.unit_label} to ${pool.blockMiles >= 1000 && pool.blockMiles % 1000 === 0 ? `${pool.blockMiles / 1000}k` : formatMiles(pool.blockMiles)} mi`
                      : null;

                  const checkedText = pool.last_checked_at ? `Checked ${shortDate(pool.last_checked_at)}` : null;

                  const subtitle = wide
                    ? [blockHint, pool.cards_note || null, checkedText].filter(Boolean).join(' · ') || 'No check-ins yet'
                    : blockHint || (pool.kind === 'bank_points' ? pool.ratioLabel : checkedText) || 'No check-ins yet';

                  const expiryBadge =
                    pool.next_expiry_date && (pool.expiryUrgency === 'expired' || pool.expiryUrgency === 'soon')
                      ? {
                          text:
                            pool.next_expiry_points != null && !valuesHidden
                              ? `${formatCompactNumber(pool.next_expiry_points)} ${unitShort(pool.unit_label, pool.kind)} exp ${shortDate(pool.next_expiry_date)}`
                              : `${pool.expiryUrgency === 'expired' ? 'Expired' : 'Exp'} ${shortDate(pool.next_expiry_date)}`,
                          style:
                            pool.expiryUrgency === 'expired'
                              ? { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
                              : { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' },
                        }
                      : null;

                  if (wide) {
                    return (
                      <div
                        key={pool.id}
                        className="group flex items-center gap-2 px-4 py-3.5 transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                        style={{ backgroundColor: selected ? 'var(--accent-soft)' : undefined }}
                      >
                        <Button
                          type="button"
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => (selected ? closePanel() : openPanel({ type: 'checkin', poolId: pool.id }))}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <Tile colorKey={pool.name} label={pool.name} />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-body font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {pool.name}
                              </span>
                              <Badge
                                className="shrink-0 px-2 py-0.5 text-caption font-medium tabular-nums"
                                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                              >
                                {pool.ratioLabel}
                              </Badge>
                              {expiryBadge && (
                                <Badge className="shrink-0 px-2 py-0.5 text-caption font-semibold tabular-nums" style={expiryBadge.style}>
                                  {expiryBadge.text}
                                </Badge>
                              )}
                            </span>
                            <span className="truncate text-caption tabular-nums" style={subTone}>
                              {subtitle}
                            </span>
                            {pool.expiry_rule && (
                              <span className="inline-flex items-center gap-1 truncate text-caption" style={subTone}>
                                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="truncate">{pool.expiry_rule}</span>
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-0.5 pl-2">
                            <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                              {valuesHidden ? HIDDEN_VALUE : `${formatMiles(pool.equivalentMiles)} mi`}
                            </span>
                            {pool.kind === 'bank_points' && (
                              <span className="text-caption tabular-nums" style={subTone}>
                                {valuesHidden ? HIDDEN_VALUE : `${formatCompactNumber(pool.balance)} ${pool.unit_label}`}
                              </span>
                            )}
                          </span>
                        </Button>

                        <Button
                          type="button"
                          onClick={() => openPanel({ type: 'edit_pool', poolId: pool.id })}
                          aria-label={`Edit ${pool.name}`}
                          title="Edit pool"
                          className={`flex h-9 min-h-0 w-9 min-w-0 shrink-0 items-center justify-center rounded-xl transition-opacity [@media(hover:hover)]:hover:bg-[var(--bg-subtle)] ${
                            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
                          }`}
                          style={subTone}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </div>
                    );
                  }

                  return (
                    <Button
                      key={pool.id}
                      type="button"
                      onClick={() => openPanel({ type: 'checkin', poolId: pool.id })}
                      className="press flex min-h-[64px] w-full items-center gap-3 px-4 py-3.5 text-left"
                    >
                      <Tile colorKey={pool.name} label={pool.name} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-body font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {pool.name}
                          </span>
                          {expiryBadge && (
                            <Badge className="shrink-0 px-2 py-0.5 text-caption font-semibold tabular-nums" style={expiryBadge.style}>
                              {expiryBadge.text}
                            </Badge>
                          )}
                        </span>
                        <span className="truncate text-caption tabular-nums" style={muted}>
                          {subtitle}
                        </span>
                        {pool.expiry_rule && (
                          <span className="line-clamp-2 text-caption text-pretty" style={muted}>
                            {pool.expiry_rule}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5 pl-2">
                        <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                          {valuesHidden ? HIDDEN_VALUE : `${formatMiles(pool.equivalentMiles)} mi`}
                        </span>
                        {pool.kind === 'bank_points' && (
                          <span className="text-caption tabular-nums" style={muted}>
                            {valuesHidden ? HIDDEN_VALUE : `${formatCompactNumber(pool.balance)} ${pool.unit_label}`}
                          </span>
                        )}
                      </span>
                    </Button>
                  );
                })}
              </Card>
            </section>

            <section className="flex flex-col gap-3" aria-label="Miles activity">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-heading">Activity</h2>
                {activityRows.length > 0 && (
                  <span className="text-caption tabular-nums" style={muted}>
                    {activityRows.length} {activityRows.length === 1 ? 'entry' : 'entries'}
                  </span>
                )}
              </div>

              {activityRows.length === 0 ? (
                <Card variant="flat" className="rounded-3xl p-5">
                  <p className="text-body" style={muted}>
                    No check-ins, conversions, or redemptions logged yet. {wide ? 'Click' : 'Tap'} any pool above to record your current balance.
                  </p>
                </Card>
              ) : (
                <Card variant="flat" className="divider-list overflow-hidden rounded-3xl">
                  {activityRows.map((row) => {
                    const selectedEntry = wide && panel?.type === 'entry_detail' && panel.rowId === row.id;
                    const entrySubTone = selectedEntry ? secondary : muted;
                    const amountColor =
                      row.tone === 'positive'
                        ? 'var(--positive)'
                        : row.tone === 'negative'
                          ? 'var(--negative)'
                          : row.tone === 'outflow'
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)';

                    const amountBlock = (
                      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                        <span className="text-body font-semibold tabular-nums" style={{ color: amountColor }}>
                          {row.primaryText}
                        </span>
                        {row.secondaryText && (
                          <span className="text-caption tabular-nums" style={entrySubTone}>
                            {row.secondaryText}
                          </span>
                        )}
                      </div>
                    );

                    if (wide) {
                      return (
                        <div
                          key={row.id}
                          className="group flex items-center gap-3 px-4 py-3 transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                          style={{ backgroundColor: selectedEntry ? 'var(--accent-soft)' : undefined }}
                        >
                          <Button
                            type="button"
                            aria-current={selectedEntry ? 'true' : undefined}
                            onClick={() => (selectedEntry ? closePanel() : openPanel({ type: 'entry_detail', rowId: row.id }))}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <Tile colorKey={row.tileKey} label={row.tileLabel} transfer={row.isTransfer} size={36} />
                            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="truncate text-body font-medium" style={{ color: 'var(--text-primary)' }}>
                                {row.title}
                              </span>
                              <span className="truncate text-caption tabular-nums" style={entrySubTone}>
                                {row.subtitle}
                              </span>
                            </span>
                          </Button>
                          <Button
                            type="button"
                            onClick={() => setDeleteEntryCandidate(row)}
                            aria-label={`Remove ${row.title} entry`}
                            title="Remove entry"
                            className={`flex h-8 min-h-0 w-8 min-w-0 shrink-0 items-center justify-center rounded-lg transition-opacity [@media(hover:hover)]:hover:bg-[var(--negative-soft)] ${
                              selectedEntry ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
                            }`}
                            style={entrySubTone}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                          {amountBlock}
                        </div>
                      );
                    }

                    return (
                      <SwipeRow
                        key={row.id}
                        surface="var(--bg-surface)"
                        left={{
                          label: 'Remove',
                          icon: <Trash2 />,
                          tone: 'negative',
                          mode: 'return',
                          onAction: () => {
                            setDeleteEntryCandidate(row);
                            return true;
                          },
                        }}
                      >
                        <Button
                          type="button"
                          onClick={() => openPanel({ type: 'entry_detail', rowId: row.id })}
                          className="press flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-left"
                        >
                          <Tile colorKey={row.tileKey} label={row.tileLabel} transfer={row.isTransfer} size={36} />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-body font-medium" style={{ color: 'var(--text-primary)' }}>
                              {row.title}
                            </span>
                            <span className="line-clamp-2 text-caption tabular-nums" style={muted}>
                              {row.subtitle}
                            </span>
                          </span>
                          {amountBlock}
                        </Button>
                      </SwipeRow>
                    );
                  })}
                </Card>
              )}
            </section>
          </>
        )}
      </div>

      {/* Desktop sticky right rail (xl+): Active form panel or summary (hidden on empty state unless adding) */}
      {showDesktopRail && (
        <aside className="xl:sticky xl:top-8 xl:col-start-2 xl:row-start-1">
          {panel ? (
            <Sheet
              inline
              open
              financialForm={panel.type !== 'entry_detail'}
              dirty={panelDirty}
              dismissible={!saving}
              onClose={closePanel}
              title={panelTitle}
            >
              {panelContent}
            </Sheet>
          ) : (
            <MilesSummaryPanel
              summary={summary}
              primaryAirlineName={primaryAirlineName}
              canTransfer={canTransfer}
              canRedeem={canRedeem}
            />
          )}
        </aside>
      )}

      {/* Mobile / tablet sheet (< xl) */}
      {!wide && (
        <Sheet
          financialForm={panel?.type !== 'entry_detail'}
          open={panel !== null}
          dirty={panelDirty}
          dismissible={!saving}
          onClose={closePanel}
          title={panelTitle}
        >
          {panelContent}
        </Sheet>
      )}

      {/* Delete pool confirmation */}
      <ConfirmDialog
        open={deletePoolCandidate !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setDeletePoolCandidate(null);
        }}
        title={`Delete ${deletePoolCandidate?.name ?? 'pool'}?`}
        description="This removes the pool and all of its logged check-ins and redemptions."
        cancelLabel="Cancel"
        confirmLabel={saving ? 'Deleting…' : 'Delete pool'}
        confirmTone="destructive"
        busy={saving}
        onConfirm={() => {
          if (deletePoolCandidate) void confirmDeletePool(deletePoolCandidate);
        }}
      />

      {/* Delete entry confirmation */}
      <ConfirmDialog
        open={deleteEntryCandidate !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setDeleteEntryCandidate(null);
        }}
        title="Remove activity entry?"
        description={deleteEntryCandidate?.deletePrompt ?? ''}
        cancelLabel="Cancel"
        confirmLabel={saving ? 'Removing…' : 'Remove entry'}
        confirmTone="destructive"
        busy={saving}
        onConfirm={() => {
          if (deleteEntryCandidate) void confirmDeleteEntry(deleteEntryCandidate);
        }}
      />
    </div>
  );
}
