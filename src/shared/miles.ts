import type {
  EnrichedMilesPool,
  MilesExpiryUrgency,
  MilesPoolKind,
  MilesPoolRecord,
  MilesPresetId,
  MilesSummary,
} from './types';

export interface MilesPreset {
  id: MilesPresetId;
  name: string;
  shortLabel: string;
  kind: MilesPoolKind;
  unitLabel: string;
  ratioPoints: number;
  ratioMiles: number;
  transferBlockPoints: number;
  transferFeeSgd: number;
  defaultCardsNote: string;
  expiryRule: string;
  helper: string;
}

export const MILES_PRESETS: readonly MilesPreset[] = [
  {
    id: 'krisflyer',
    name: 'KrisFlyer',
    shortLabel: 'KrisFlyer',
    kind: 'airline',
    unitLabel: 'miles',
    ratioPoints: 1,
    ratioMiles: 1,
    transferBlockPoints: 0,
    transferFeeSgd: 0,
    defaultCardsNote: '',
    expiryRule: '3 years from end of month earned',
    helper: '1:1 airline miles · expires 3 yrs (monthly)',
  },
  {
    id: 'citi_rewards',
    name: 'Citi Rewards',
    shortLabel: 'Citi Rewards',
    kind: 'bank_points',
    unitLabel: 'pts',
    ratioPoints: 2.5,
    ratioMiles: 1,
    transferBlockPoints: 25000,
    transferFeeSgd: 27.25,
    defaultCardsNote: '',
    expiryRule: '5 years from card anniversary',
    helper: '2.5 pts = 1 mi · 25,000 pt blocks · expires 5 yrs (non-pooling)',
  },
  {
    id: 'dbs_points',
    name: 'DBS Points',
    shortLabel: 'DBS Points',
    kind: 'bank_points',
    unitLabel: 'pts',
    ratioPoints: 1,
    ratioMiles: 2,
    transferBlockPoints: 5000,
    transferFeeSgd: 27.25,
    defaultCardsNote: '',
    expiryRule: '1 year (WWMC) · No expiry (Altitude)',
    helper: '1 pt = 2 mi · 5,000 pt blocks · 1 yr (WWMC) / no expiry (Altitude)',
  },
  {
    id: 'uob_unidollar',
    name: 'UOB UNI$',
    shortLabel: 'UOB UNI$',
    kind: 'bank_points',
    unitLabel: 'UNI$',
    ratioPoints: 1,
    ratioMiles: 2,
    transferBlockPoints: 5000,
    transferFeeSgd: 25,
    defaultCardsNote: '',
    expiryRule: '2 years from end of quarter earned',
    helper: '1 UNI$ = 2 mi · 5,000 UNI$ blocks · expires 2 yrs (quarterly)',
  },
] as const;

export function getMilesPreset(id: string): MilesPreset | undefined {
  return MILES_PRESETS.find((preset) => preset.id === id);
}

/** Converts native points/miles into KrisFlyer-equivalent miles (whole miles, rounded down for positive values). */
export function toEquivalentMiles(points: number, ratioPoints: number, ratioMiles: number): number {
  if (!Number.isFinite(points) || !Number.isFinite(ratioPoints) || !Number.isFinite(ratioMiles) || ratioPoints <= 0 || ratioMiles <= 0) {
    return 0;
  }
  const raw = (points * ratioMiles) / ratioPoints;
  if (raw >= 0) return Math.floor(raw + 1e-9);
  return Math.ceil(raw - 1e-9);
}

/** Converts KrisFlyer-equivalent miles into a target pool's native unit. */
export function fromEquivalentMiles(miles: number, ratioPoints: number, ratioMiles: number): number {
  if (!Number.isFinite(miles) || !Number.isFinite(ratioPoints) || !Number.isFinite(ratioMiles) || ratioPoints <= 0 || ratioMiles <= 0) {
    return 0;
  }
  const raw = (miles * ratioPoints) / ratioMiles;
  return Math.round(raw * 100) / 100;
}

export function formatRatioLabel(pool: Pick<MilesPoolRecord, 'kind' | 'unit_label' | 'ratio_points' | 'ratio_miles'>): string {
  if (pool.kind === 'airline' && pool.ratio_points === 1 && pool.ratio_miles === 1) {
    return '1:1 miles';
  }
  const unit = pool.ratio_points === 1 && pool.unit_label === 'pts' ? 'pt' : pool.unit_label;
  return `${formatCompactNumber(pool.ratio_points)} ${unit} = ${formatCompactNumber(pool.ratio_miles)} mi`;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatMiles(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatSignedPoints(delta: number, unitLabel: string): string {
  if (!Number.isFinite(delta)) return `0 ${unitLabel}`;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  return `${sign}${formatCompactNumber(Math.abs(delta))} ${unitLabel}`;
}

export function daysUntilExpiry(isoDate: string | null | undefined, todayIso?: string): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const ref = todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? todayIso : new Date().toISOString().slice(0, 10);
  const [ey, em, ed] = isoDate.split('-').map(Number);
  const [ty, tm, td] = ref.split('-').map(Number);
  const endUtc = Date.UTC(ey, em - 1, ed);
  const startUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((endUtc - startUtc) / 86_400_000);
}

export function getExpiryUrgency(days: number | null): MilesExpiryUrgency {
  if (days === null) return null;
  if (days < 0) return 'expired';
  if (days <= 90) return 'soon';
  return 'upcoming';
}

export function enrichMilesPool(pool: MilesPoolRecord, todayIso?: string): EnrichedMilesPool {
  const equivalentMiles = Math.max(0, toEquivalentMiles(pool.balance, pool.ratio_points, pool.ratio_miles));
  const blockSize = pool.kind === 'bank_points' && pool.transfer_block_points > 0 ? pool.transfer_block_points : 0;
  const blockMiles = blockSize > 0 ? toEquivalentMiles(blockSize, pool.ratio_points, pool.ratio_miles) : 0;
  const days = daysUntilExpiry(pool.next_expiry_date, todayIso);
  const expiryUrgency = getExpiryUrgency(days);
  const expiry_rule = pool.expiry_rule || getMilesPreset(pool.preset)?.expiryRule || '';

  if (pool.kind === 'airline' || blockSize <= 0) {
    return {
      ...pool,
      expiry_rule,
      equivalentMiles,
      usableMiles: equivalentMiles,
      fullBlocks: 0,
      blockMiles,
      orphanPoints: 0,
      pointsToNextBlock: 0,
      ratioLabel: formatRatioLabel(pool),
      daysUntilExpiry: days,
      expiryUrgency,
    };
  }

  const fullBlocks = Math.floor(Math.max(0, pool.balance) / blockSize + 1e-9);
  const convertiblePoints = fullBlocks * blockSize;
  const usableMiles = toEquivalentMiles(convertiblePoints, pool.ratio_points, pool.ratio_miles);
  const orphanPoints = Math.max(0, Math.round((pool.balance - convertiblePoints) * 100) / 100);
  const pointsToNextBlock =
    orphanPoints === 0 ? blockSize : Math.max(0, Math.round((blockSize - orphanPoints) * 100) / 100);

  return {
    ...pool,
    expiry_rule,
    equivalentMiles,
    usableMiles,
    fullBlocks,
    blockMiles,
    orphanPoints,
    pointsToNextBlock,
    ratioLabel: formatRatioLabel(pool),
    daysUntilExpiry: days,
    expiryUrgency,
  };
}

export function summarizeMiles(pools: EnrichedMilesPool[]): MilesSummary {
  let airlineMiles = 0;
  let bankEquivalentMiles = 0;
  let bankConvertibleMiles = 0;
  let expiringSoonCount = 0;

  for (const pool of pools) {
    if (pool.kind === 'airline') {
      airlineMiles += pool.equivalentMiles;
    } else {
      bankEquivalentMiles += pool.equivalentMiles;
      bankConvertibleMiles += pool.usableMiles;
    }
    if (pool.expiryUrgency === 'expired' || pool.expiryUrgency === 'soon') {
      expiringSoonCount += 1;
    }
  }

  return {
    totalEquivalentMiles: airlineMiles + bankEquivalentMiles,
    usableMilesNow: airlineMiles + bankConvertibleMiles,
    airlineMiles,
    bankEquivalentMiles,
    bankConvertibleMiles,
    poolCount: pools.length,
    expiringSoonCount,
  };
}
