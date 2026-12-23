/** In-memory API for the real App entrypoint. Installed only by vite --mode mock. */
import type { Plugin } from 'vite';
import type {
  BudgetMonthResponse,
  EnrichedHolding,
  EnrichedMilesEntry,
  EnrichedRsuGrant,
  EnrichedRsuTranche,
  MilesEntryRecord,
  MilesPoolRecord,
  MilesResponse,
  OverviewResponse,
  PortfolioResponse,
  RsuSummary,
  RsuTrancheStatus,
  RsuYearBreakdown,
  UpcomingRsuVest,
} from '../src/shared/types';
import { DEFAULT_APPEARANCE, DEFAULT_EXPERIMENTAL_FEATURES } from '../src/shared/types';
import { combinePurchase, sameInstrument } from '../src/shared/portfolio';
import { enrichMilesPool, fromEquivalentMiles, getMilesPreset, summarizeMiles, toEquivalentMiles } from '../src/shared/miles';
import { computeEffectiveTrancheStatus, daysBetweenIso, generateVestingSchedule } from '../src/shared/rsu';
const accounts = [
  { id: 'sample-bank', name: 'DBS Multiplier', offbudget: false, closed: false, account_group_id: 'sample-banks', workingBalance: 485025, clearedBalance: 485025, unclearedBalance: 0 },
  { id: 'sample-ocbc', name: 'OCBC 360', offbudget: false, closed: false, account_group_id: 'sample-banks', workingBalance: 1210050, clearedBalance: 1210050, unclearedBalance: 0 },
  { id: 'sample-uob-one', name: 'UOB One Card', offbudget: false, closed: false, account_group_id: 'sample-cards', workingBalance: -84312, clearedBalance: -84312, unclearedBalance: 0 },
  { id: 'sample-citi', name: 'Citi Rewards', offbudget: false, closed: false, account_group_id: 'sample-cards', workingBalance: -21890, clearedBalance: -21890, unclearedBalance: 0 },
  { id: 'sample-youtrip', name: 'YouTrip', offbudget: false, closed: false, account_group_id: null, workingBalance: 12040, clearedBalance: 12040, unclearedBalance: 0 },
  { id: 'sample-broker', name: 'Sample brokerage', offbudget: true, closed: false, account_group_id: 'sample-investments', workingBalance: 0, clearedBalance: 0, unclearedBalance: 0 },
  { id: 'sample-cpf', name: 'CPF Ordinary Account', offbudget: true, closed: false, account_group_id: 'sample-investments', workingBalance: 4823100, clearedBalance: 4823100, unclearedBalance: 0 },
  { id: 'sample-old-posb', name: 'POSB Savings (old)', offbudget: false, closed: true, account_group_id: null, workingBalance: 0, clearedBalance: 0, unclearedBalance: 0 },
];
const accountGroups = [
  { id: 'sample-banks', name: 'Banks' },
  { id: 'sample-cards', name: 'Credit cards' },
  { id: 'sample-investments', name: 'Investments' },
];
const accountLinks: Record<string, Array<{ fingerprint: string; kind: 'card' | 'account' | 'wallet' | 'alert'; label: string; accountId: string; source: 'learned' | 'manual'; conflicts: number; updatedAt: string }>> = {
  'sample-uob-one': [{ fingerprint: 'uob-card-4821', kind: 'card', label: 'UOB card ••4821', accountId: 'sample-uob-one', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' }],
  'sample-citi': [{ fingerprint: 'citi-card-0093', kind: 'card', label: 'Citi card ••0093', accountId: 'sample-citi', source: 'manual', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' }],
  'sample-bank': [
    { fingerprint: 'dbs-acct-2210', kind: 'account', label: 'DBS account ••2210', accountId: 'sample-bank', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' },
    { fingerprint: 'dbs-paylah', kind: 'wallet', label: 'DBS PayLah!', accountId: 'sample-bank', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' },
  ],
};
const makeHolding = (id: string, symbol: string, name: string, type: 'stock' | 'etf' | 'crypto', quantity: number, price: number): EnrichedHolding => ({
  id, symbol, name, asset_type: type, provider_id: type === 'crypto' ? 'tether' : symbol, quantity, avg_cost: type === 'etf' ? 100 : 0,
  currency: 'USD', actual_account_id: 'sample-broker', notes: '', updated_at: new Date().toISOString(), price, priceCurrency: 'USD',
  change24hPct: type === 'crypto' ? -0.01 : 0.65, fxRateToBase: 1.29, marketValueNative: quantity * price, marketValueBase: quantity * price * 1.29,
  costBasisBase: type === 'etf' ? quantity * 100 * 1.29 : 0, unrealizedPnlBase: type === 'etf' ? quantity * (price - 100) * 1.29 : null,
  unrealizedPnlPct: type === 'etf' ? price - 100 : null, dayChangeBase: type === 'etf' ? 12.35 : -0.02, fetchedAt: new Date().toISOString(), stale: false,
});
let holdings = [
  { ...makeHolding('sample-stock', 'AAPL', 'Apple', 'stock', 10, 200), avg_cost: 150 },
  makeHolding('sample-etf', 'VWRA.L', 'Vanguard FTSE All-World ETF', 'etf', 20, 135),
  makeHolding('sample-usdt', 'USDT', 'Tether', 'crypto', 168.31, 0.99923),
];
const searches = [
  { symbol: 'AAPL', name: 'Apple Inc.', asset_type: 'stock', provider_id: 'AAPL', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'MSFT', name: 'Microsoft Corporation', asset_type: 'stock', provider_id: 'MSFT', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'AMZN', name: 'Amazon.com, Inc.', asset_type: 'stock', provider_id: 'AMZN', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'META', name: 'Meta Platforms, Inc.', asset_type: 'stock', provider_id: 'META', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', asset_type: 'stock', provider_id: 'NVDA', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'VWRA.L', name: 'Vanguard FTSE All-World ETF', asset_type: 'etf', provider_id: 'VWRA.L', currency: 'USD', exchange: 'LSE' },
  { symbol: 'USDT', name: 'Tether', asset_type: 'crypto', provider_id: 'tether', currency: 'USD' },
  { symbol: 'BTC', name: 'Bitcoin', asset_type: 'crypto', provider_id: 'bitcoin', currency: 'USD' },
];
const mockQuotes: Record<string, { price: number; change24hPct: number; currency: string }> = {
  AAPL: { price: 228.5, change24hPct: 0.65, currency: 'USD' },
  MSFT: { price: 442.0, change24hPct: 0.42, currency: 'USD' },
  AMZN: { price: 214.2, change24hPct: -0.35, currency: 'USD' },
  META: { price: 612.8, change24hPct: 0.88, currency: 'USD' },
  NVDA: { price: 142.4, change24hPct: 1.95, currency: 'USD' },
};

interface MockRsuTranche {
  id: string;
  grant_id: string;
  vest_date: string;
  units: number;
  status: RsuTrancheStatus;
  vested_price: number | null;
  withheld_units: number;
  notes: string | null;
}

interface MockRsuGrant {
  id: string;
  symbol: string;
  name: string;
  provider_id: string;
  grant_name: string;
  grant_date: string;
  grant_price: number;
  currency: string;
  tax_withhold_pct: number;
  include_in_total: boolean;
  actual_account_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  tranches: MockRsuTranche[];
}

const seedSampleTranches: MockRsuTranche[] = generateVestingSchedule({
  pattern: 'frontloaded_38_32_20_10',
  frequency: 'monthly',
  totalUnits: 400,
  startDate: '2026-09-15',
  firstVestDate: '2026-11-15',
  firstVestMonths: 2,
  roundWholeShares: true,
}).map((t, idx) => ({
  id: `sample-tr-${idx + 1}`,
  grant_id: 'sample-rsu-aapl',
  vest_date: t.vest_date,
  units: t.units,
  status: t.status,
  vested_price: idx === 0 ? 220.5 : null,
  withheld_units: 0,
  notes: null,
}));

let rsuGrants: MockRsuGrant[] = [
  {
    id: 'sample-rsu-aapl',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    provider_id: 'AAPL',
    grant_name: 'New-hire grant',
    grant_date: '2026-09-15',
    grant_price: 215,
    currency: 'USD',
    tax_withhold_pct: 0,
    include_in_total: true,
    actual_account_id: null,
    notes: 'Sample 4-year grant',
    created_at: '2026-09-15T00:00:00Z',
    updated_at: '2026-09-15T00:00:00Z',
    tranches: seedSampleTranches,
  },
];

function enrichMockRsus(): { grants: EnrichedRsuGrant[]; summary: RsuSummary; includedHeldValueBase: number; includedCostBase: number; includedDayChangeBase: number } {
  const today = new Date().toISOString().slice(0, 10);
  const upcoming: UpcomingRsuVest[] = [];
  const yearMap = new Map<string, RsuYearBreakdown>();
  let heldTotal = 0;
  let includedHeldTotal = 0;
  let includedCostTotal = 0;
  let includedDayChangeTotal = 0;
  let unvestedGrossTotal = 0;
  let unvestedNetTotal = 0;
  let next12mGrossTotal = 0;
  let next12mNetTotal = 0;

  const enriched: EnrichedRsuGrant[] = rsuGrants.map((g) => {
    const q = mockQuotes[g.provider_id.toUpperCase()] ?? mockQuotes[g.symbol.toUpperCase()] ?? { price: g.grant_price || 150, change24hPct: 0.5, currency: g.currency };
    const fx = g.currency === 'SGD' ? 1 : 1.2948;
    const taxFrac = Math.min(99, Math.max(0, g.tax_withhold_pct)) / 100;

    let totalUnits = 0;
    let vestedUnits = 0;
    let heldUnits = 0;
    let soldUnits = 0;
    let transferredUnits = 0;
    let unvestedUnits = 0;
    let unvestedNetUnits = 0;
    let forfeitedUnits = 0;
    let grantCostBase = 0;
    let firstUnvested: EnrichedRsuGrant['nextVest'] = null;

    const tranches: EnrichedRsuTranche[] = [...g.tranches]
      .sort((a, b) => a.vest_date.localeCompare(b.vest_date))
      .map((t) => {
        const eff = computeEffectiveTrancheStatus(t.status, t.vest_date, today);
        const days = daysBetweenIso(today, t.vest_date);
        const netUnits = eff === 'forfeited'
          ? 0
          : eff === 'unvested'
            ? Math.max(0, t.units * (1 - taxFrac))
            : Math.max(0, t.units - (t.withheld_units || 0));
        const grossValueNative = t.units * q.price;
        const netValueNative = netUnits * q.price;
        const grossValueBase = grossValueNative * fx;
        const netValueBase = netValueNative * fx;
        const basisPrice = t.vested_price ?? g.grant_price;
        const costBasisBase = basisPrice > 0 ? netUnits * basisPrice * fx : 0;
        const unrealizedPnlBase = eff === 'vested' && costBasisBase > 0 ? netValueBase - costBasisBase : null;

        if (eff === 'forfeited') {
          forfeitedUnits += t.units;
        } else {
          totalUnits += t.units;
          const yr = t.vest_date.slice(0, 4);
          const row = yearMap.get(yr) ?? { year: yr, units: 0, grossValueBase: 0, netValueBase: 0, vestedValueBase: 0, unvestedValueBase: 0 };
          row.units = Math.round((row.units + t.units) * 10_000) / 10_000;
          row.grossValueBase += grossValueBase;
          row.netValueBase += netValueBase;
          if (eff === 'unvested') row.unvestedValueBase += netValueBase;
          else row.vestedValueBase += netValueBase;
          yearMap.set(yr, row);
        }
        if (eff === 'vested') {
          vestedUnits += t.units;
          heldUnits += netUnits;
          grantCostBase += costBasisBase;
        } else if (eff === 'sold') {
          vestedUnits += t.units;
          soldUnits += netUnits;
        } else if (eff === 'transferred') {
          vestedUnits += t.units;
          transferredUnits += netUnits;
        } else if (eff === 'unvested') {
          unvestedUnits += t.units;
          unvestedNetUnits += netUnits;
          unvestedGrossTotal += grossValueBase;
          unvestedNetTotal += netValueBase;
          if (!firstUnvested) {
            firstUnvested = {
              trancheId: t.id,
              vestDate: t.vest_date,
              units: t.units,
              netUnits,
              netValueBase,
              daysUntilVest: days,
            };
          }
          if (days <= 365) {
            next12mGrossTotal += grossValueBase;
            next12mNetTotal += netValueBase;
          }
          upcoming.push({
            grantId: g.id,
            trancheId: t.id,
            symbol: g.symbol,
            name: g.name,
            grantName: g.grant_name,
            vestDate: t.vest_date,
            daysUntilVest: days,
            units: t.units,
            netUnits,
            grossValueBase,
            netValueBase,
          });
        }
        return {
          ...t,
          effectiveStatus: eff,
          netUnits,
          daysUntilVest: days,
          grossValueNative,
          netValueNative,
          grossValueBase,
          netValueBase,
          costBasisBase,
          unrealizedPnlBase,
        };
      });

    const heldValueNative = heldUnits * q.price;
    const heldValueBase = heldValueNative * fx;
    const unrealizedPnlBase = grantCostBase > 0 ? heldValueBase - grantCostBase : null;
    const unrealizedPnlPct = unrealizedPnlBase !== null && grantCostBase > 0 ? (unrealizedPnlBase / grantCostBase) * 100 : null;
    const unvestedGrossValueBase = unvestedUnits * q.price * fx;
    const unvestedNetValueBase = unvestedNetUnits * q.price * fx;
    const dayChangeBase = heldValueBase * (q.change24hPct / 100);
    heldTotal += heldValueBase;
    if (g.include_in_total) {
      includedHeldTotal += heldValueBase;
      includedCostTotal += grantCostBase;
      includedDayChangeTotal += dayChangeBase;
    }

    return {
      ...g,
      price: q.price,
      priceCurrency: q.currency,
      change24hPct: q.change24hPct,
      fxRateToBase: fx,
      fetchedAt: new Date().toISOString(),
      stale: false,
      totalUnits,
      vestedUnits,
      heldUnits,
      soldUnits,
      transferredUnits,
      unvestedUnits,
      unvestedNetUnits,
      forfeitedUnits,
      vestedPct: totalUnits > 0 ? (vestedUnits / totalUnits) * 100 : 0,
      heldValueNative,
      heldValueBase,
      costBasisBase: grantCostBase,
      unrealizedPnlBase,
      unrealizedPnlPct,
      unvestedGrossValueBase,
      unvestedNetValueBase,
      dayChangeBase,
      nextVest: firstUnvested,
      tranches,
    };
  });

  upcoming.sort((a, b) => a.vestDate.localeCompare(b.vestDate));
  const byYear = [...yearMap.values()].sort((a, b) => a.year.localeCompare(b.year));

  return {
    grants: enriched,
    includedHeldValueBase: includedHeldTotal,
    includedCostBase: includedCostTotal,
    includedDayChangeBase: includedDayChangeTotal,
    summary: {
      grantCount: enriched.length,
      heldValueBase: heldTotal,
      includedHeldValueBase: includedHeldTotal,
      unvestedGrossValueBase: unvestedGrossTotal,
      unvestedNetValueBase: unvestedNetTotal,
      next12mGrossValueBase: next12mGrossTotal,
      next12mNetValueBase: next12mNetTotal,
      nextVest: upcoming[0] ?? null,
      upcomingTranches: upcoming,
      byYear,
    },
  };
}

const requests: unknown[] = [];
const receipts = new Map<string, unknown>();

function portfolio() {
  holdings = holdings.map((h) => {
    const price = h.asset_type === 'cash' ? 1 : h.price || 135;
    const fxRateToBase = h.currency === 'SGD' ? 1 : 1.29;
    const nativeValue = h.quantity * price;
    const cost = h.quantity * h.avg_cost * fxRateToBase;
    return { ...h, priceCurrency: h.currency, fxRateToBase, marketValueNative: nativeValue, marketValueBase: nativeValue * fxRateToBase, costBasisBase: cost, unrealizedPnlBase: h.avg_cost > 0 ? nativeValue * fxRateToBase - cost : null, unrealizedPnlPct: cost > 0 ? (nativeValue * fxRateToBase - cost) / cost * 100 : null, dayChangeBase: h.change24hPct === null ? null : nativeValue * fxRateToBase * h.change24hPct / 100 };
  });
  const rsu = enrichMockRsus();
  const byType = { stock: 0, etf: 0, crypto: 0, rsu: rsu.includedHeldValueBase, cash: 0 };
  for (const h of holdings) byType[h.asset_type] += h.marketValueBase || 0;
  const costBasisBase = holdings.reduce((sum, h) => sum + h.costBasisBase, 0) + rsu.includedCostBase;
  const unrealizedPnlBase = holdings.reduce((sum, h) => sum + (h.unrealizedPnlBase || 0), 0) + (rsu.includedCostBase > 0 ? rsu.includedHeldValueBase - rsu.includedCostBase : 0);
  const marketValueBase = Object.values(byType).reduce((a, b) => a + b, 0);
  const dayChangeBase = holdings.reduce((sum, h) => sum + (h.dayChangeBase || 0), 0) + rsu.includedDayChangeBase;
  return {
    baseCurrency: 'SGD', holdings, rsuGrants: rsu.grants,
    rsuSummary: rsu.summary,
    totals: { marketValueBase, costBasisBase, unrealizedPnlBase, unrealizedPnlPct: costBasisBase > 0 ? unrealizedPnlBase / costBasisBase * 100 : 0, dayChangeBase, dayChangePct: marketValueBase > dayChangeBase ? dayChangeBase / (marketValueBase - dayChangeBase) * 100 : 0, byType },
    fxRates: { USD: 1.2948, SGD: 1 }, refreshedAt: new Date().toISOString(),
  } as PortfolioResponse;
}
async function dispatch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input, 'http://kopi.mock');
  if (url.pathname === '/api/portfolio/search') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const type = url.searchParams.get('type');
    return Response.json({
      results: searches.filter((h) => (!type || type === 'all' || h.asset_type === type) && `${h.name} ${h.symbol}`.toLowerCase().includes(q)),
    });
  }
  if (url.pathname === '/api/portfolio') return Response.json(portfolio());
  if (url.pathname === '/api/portfolio/rsus' && init?.method === 'POST') {
    const data = JSON.parse(String(init.body));
    const id = `sample-rsu-${Date.now()}`;
    const now = new Date().toISOString();
    rsuGrants = [
      ...rsuGrants,
      {
        id,
        symbol: String(data.symbol || '').toUpperCase(),
        name: String(data.name || data.symbol || ''),
        provider_id: String(data.provider_id || data.symbol || '').toUpperCase(),
        grant_name: String(data.grant_name || ''),
        grant_date: String(data.grant_date || now.slice(0, 10)),
        grant_price: Number(data.grant_price || 0),
        currency: String(data.currency || 'USD').toUpperCase(),
        tax_withhold_pct: Number(data.tax_withhold_pct || 0),
        include_in_total: data.include_in_total !== false,
        actual_account_id: data.actual_account_id || null,
        notes: data.notes || null,
        created_at: now,
        updated_at: now,
        tranches: (Array.isArray(data.tranches) ? data.tranches : []).map((t: Record<string, unknown>, idx: number) => ({
          id: `${id}-tr-${idx + 1}`,
          grant_id: id,
          vest_date: String(t.vest_date),
          units: Number(t.units),
          status: (t.status as RsuTrancheStatus) || 'scheduled',
          vested_price: t.vested_price === null || t.vested_price === undefined ? null : Number(t.vested_price),
          withheld_units: Number(t.withheld_units || 0),
          notes: t.notes ? String(t.notes) : null,
        })),
      },
    ];
    return Response.json({ id, ok: true }, { status: 201 });
  }
  const rsuTrancheMatch = /^\/api\/portfolio\/rsus\/([^/]+)\/tranches(?:\/([^/]+))?$/.exec(url.pathname);
  if (rsuTrancheMatch) {
    const [, grantId, trancheId] = rsuTrancheMatch;
    const grant = rsuGrants.find((g) => g.id === grantId);
    if (!grant) return Response.json({ error: 'Grant not found' }, { status: 404 });
    if (init?.method === 'POST' && !trancheId) {
      const data = JSON.parse(String(init.body));
      const newTr: MockRsuTranche = {
        id: `${grantId}-tr-${Date.now()}`,
        grant_id: grantId,
        vest_date: String(data.vest_date),
        units: Number(data.units),
        status: (data.status as RsuTrancheStatus) || 'scheduled',
        vested_price: data.vested_price === null || data.vested_price === undefined ? null : Number(data.vested_price),
        withheld_units: Number(data.withheld_units || 0),
        notes: data.notes ? String(data.notes) : null,
      };
      grant.tranches = [...grant.tranches, newTr];
      return Response.json({ id: newTr.id, ok: true }, { status: 201 });
    }
    if (init?.method === 'PATCH' && trancheId) {
      const data = JSON.parse(String(init.body));
      grant.tranches = grant.tranches.map((t) => (t.id === trancheId ? { ...t, ...data } : t));
      return Response.json({ ok: true });
    }
    if (init?.method === 'DELETE' && trancheId) {
      grant.tranches = grant.tranches.filter((t) => t.id !== trancheId);
      return Response.json({ ok: true });
    }
  }
  const rsuTransferMatch = /^\/api\/portfolio\/rsus\/([^/]+)\/transfer$/.exec(url.pathname);
  if (rsuTransferMatch && init?.method === 'POST') {
    const [, grantId] = rsuTransferMatch;
    const grant = rsuGrants.find((g) => g.id === grantId);
    if (!grant) return Response.json({ error: 'RSU grant not found' }, { status: 404 });
    const data = JSON.parse(String(init.body || '{}'));
    const today = new Date().toISOString().slice(0, 10);
    const ids: string[] | undefined = Array.isArray(data.tranche_ids) ? data.tranche_ids : undefined;
    const targets = ids
      ? grant.tranches.filter((t) => ids.includes(t.id))
      : grant.tranches.filter((t) => computeEffectiveTrancheStatus(t.status, t.vest_date, today) === 'vested');
    if (!targets.length) return Response.json({ error: 'There are no vested shares available to transfer.' }, { status: 409 });
    const singleOverride = targets.length === 1 && typeof data.withheld_units === 'number';
    let netTotal = 0;
    const costPerShare = Number(data.cost_per_share || 0);
    const updates = new Map<string, { withheld: number; vestPrice: number | null }>();
    for (const t of targets) {
      const eff = computeEffectiveTrancheStatus(t.status, t.vest_date, today);
      if (eff !== 'vested') return Response.json({ error: 'Only vested shares can be transferred.' }, { status: 409 });
      const withheld = singleOverride ? Number(data.withheld_units) : (t.withheld_units || 0);
      netTotal += Math.max(0, t.units - withheld);
      updates.set(t.id, { withheld, vestPrice: t.vested_price ?? (costPerShare > 0 ? costPerShare : null) });
    }
    const accountId = data.actual_account_id ? String(data.actual_account_id) : null;
    const currency = grant.currency.toUpperCase();
    const targetShape = { asset_type: 'stock' as const, provider_id: grant.provider_id.toUpperCase() };
    const existing = data.holding_id
      ? holdings.find((h) => h.id === data.holding_id)
      : holdings.find((h) => h.asset_type === 'stock' && sameInstrument(h, targetShape) && (h.actual_account_id || null) === accountId && h.currency.toUpperCase() === currency);
    const combined = combinePurchase(existing?.quantity || 0, existing?.avg_cost || 0, netTotal, costPerShare, 0);
    const holdingId = existing?.id || `sample-rsu-transfer-${Date.now()}`;
    const q = mockQuotes[grant.symbol.toUpperCase()] || { price: costPerShare || 200, change24hPct: 0.65, currency };
    if (existing) {
      const mvNative = combined.quantity * (existing.price ?? q.price);
      const mvBase = mvNative * existing.fxRateToBase;
      const cbBase = combined.quantity * combined.averageCost * existing.fxRateToBase;
      holdings = holdings.map((h) => h.id === existing.id ? {
        ...h,
        quantity: combined.quantity,
        avg_cost: combined.averageCost,
        marketValueNative: mvNative,
        marketValueBase: mvBase,
        costBasisBase: cbBase,
        unrealizedPnlBase: mvBase - cbBase,
        unrealizedPnlPct: cbBase > 0 ? ((mvBase - cbBase) / cbBase) * 100 : null,
      } : h);
    } else {
      holdings = [
        ...holdings,
        {
          ...makeHolding(holdingId, grant.symbol.toUpperCase(), grant.name, 'stock', combined.quantity, q.price),
          avg_cost: combined.averageCost,
          actual_account_id: accountId,
          costBasisBase: combined.quantity * combined.averageCost * 1.29,
          notes: data.notes || `Transferred from ${grant.grant_name || 'RSU grant'}`,
        },
      ];
    }
    grant.tranches = grant.tranches.map((t) => {
      const u = updates.get(t.id);
      return u ? { ...t, status: 'transferred', withheld_units: u.withheld, vested_price: u.vestPrice } : t;
    });
    return Response.json({
      holdingId,
      symbol: grant.symbol.toUpperCase(),
      transferredUnits: netTotal,
      transferredCount: targets.length,
      quantity: combined.quantity,
      averageCost: combined.averageCost,
      currency,
      addedToExisting: Boolean(existing),
    });
  }
  const rsuGrantMatch = /^\/api\/portfolio\/rsus\/([^/]+)$/.exec(url.pathname);
  if (rsuGrantMatch) {
    const [, grantId] = rsuGrantMatch;
    if (init?.method === 'DELETE') {
      rsuGrants = rsuGrants.filter((g) => g.id !== grantId);
      return Response.json({ ok: true });
    }
    if (init?.method === 'PATCH') {
      const data = JSON.parse(String(init.body));
      rsuGrants = rsuGrants.map((g) => {
        if (g.id !== grantId) return g;
        return {
          ...g,
          ...data,
          id: g.id,
          updated_at: new Date().toISOString(),
          tranches: Array.isArray(data.tranches)
            ? data.tranches.map((t: Record<string, unknown>, idx: number) => ({
                id: t.id ? String(t.id) : `${g.id}-tr-${Date.now()}-${idx}`,
                grant_id: g.id,
                vest_date: String(t.vest_date),
                units: Number(t.units),
                status: (t.status as RsuTrancheStatus) || 'scheduled',
                vested_price: t.vested_price === null || t.vested_price === undefined ? null : Number(t.vested_price),
                withheld_units: Number(t.withheld_units || 0),
                notes: t.notes ? String(t.notes) : null,
              }))
            : g.tranches,
        };
      });
      return Response.json({ ok: true });
    }
  }
  if (/^\/api\/portfolio\/holdings\/[^/]+\/history$/.test(url.pathname)) {
    if (url.searchParams.has('chart-error')) return Response.json({ error: 'Sample chart unavailable. Your holdings are still shown below.' }, { status: 502 });
    const range = url.searchParams.get('range') || '1M';
    const days = ({ '1D': 1, '1W': 7, '1M': 30, '1Y': 365 } as Record<string, number>)[range] || 30;
    const h = holdings.find((holding) => holding.id === url.pathname.split('/')[4]) || holdings[0];
    const finish = Date.now();
    const endPrice = h.price || 135;
    const points = Array.from({ length: 80 }, (_, index) => ({ time: finish - days * 86400000 * (79 - index) / 79, price: endPrice * (1 - (79 - index) * 0.0006 + Math.sin(index * 0.73) * 0.006 + Math.sin(index * 0.2) * 0.01) }));
    return Response.json({ range, currency: h.currency, points, source: h.asset_type === 'crypto' ? 'CoinGecko' : 'Yahoo Finance', fetchedAt: new Date().toISOString(), stale: false });
  }
  if (url.pathname === '/api/portfolio/holdings/purchase') {
    const data = JSON.parse(String(init?.body));
    if (receipts.has(data.request_id)) return Response.json(receipts.get(data.request_id));
    const existing = holdings.find((h) => h.id === data.holding_id);
    if (existing && (existing.quantity !== data.previous_quantity || existing.avg_cost !== data.previous_average_cost)) return Response.json({ error: 'Your holding changed. Review the new average cost.' }, { status: 409 });
    if (existing && existing.avg_cost === 0 && data.opening_average_cost === undefined) return Response.json({ error: 'Enter the current average cost.' }, { status: 400 });
    if (!existing && holdings.some((h) => sameInstrument(h, data) && h.actual_account_id === data.actual_account_id)) return Response.json({ error: 'A holding already exists. Refresh and review it.' }, { status: 409 });
    const combined = combinePurchase(existing?.quantity || 0, existing?.avg_cost || data.opening_average_cost || 0, data.quantity, data.price, data.fees);
    const holdingId = existing?.id || `sample-purchase-${requests.length + 1}`;
    requests.push({ method: 'POST', ...data });
    if (existing) holdings = holdings.map((h) => h.id === holdingId ? { ...h, quantity: combined.quantity, avg_cost: combined.averageCost } : h);
    else holdings.push({ ...makeHolding(holdingId, data.symbol, data.name, data.asset_type, combined.quantity, data.price), ...data, id: holdingId, quantity: combined.quantity, avg_cost: combined.averageCost });
    const result = { holdingId, quantity: combined.quantity, averageCost: combined.averageCost, currency: data.currency, addedToExisting: Boolean(existing) };
    receipts.set(data.request_id, result);
    return Response.json(result);
  }
  if (url.pathname.startsWith('/api/portfolio/holdings')) {
    const data = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ method: init?.method, ...data });
    const id = url.pathname.split('/')[4];
    if (init?.method === 'DELETE') holdings = holdings.filter((h) => h.id !== id);
    else {
      const previous = holdings.find((h) => h.id === id) || holdings[0];
      const next = { ...previous, ...data, id: id || `sample-added-${requests.length}` };
      if (id) holdings = holdings.map((h) => h.id === id ? next : h);
      else holdings = [...holdings, next];
    }
    return Response.json({ ok: true });
  }
  if (url.pathname === '/api/portfolio/sync-actual') return Response.json({ synced: [], message: 'Dev preview only. No account balances were changed.' });
  return shellResponse(url, init);
};
const budgets = [{ id: 'sample-budget', cloudFileId: 'sample-budget', groupId: 'sample-budget', name: 'Sample budget' }];
const categories = [
  { id: 'sample-food', name: 'Food', group_id: 'sample-living' },
  { id: 'sample-transport', name: 'Transport', group_id: 'sample-living' },
  { id: 'sample-utilities', name: 'Utilities', group_id: 'sample-living' },
  { id: 'sample-shopping', name: 'Shopping', group_id: 'sample-lifestyle' },
  { id: 'sample-travel', name: 'Travel', group_id: 'sample-lifestyle' },
];
const categoryGroups = [
  { id: 'sample-living', name: 'Essentials', categories: categories.slice(0, 3) },
  { id: 'sample-lifestyle', name: 'Lifestyle', categories: categories.slice(3) },
];
const payees = [
  { id: 'sample-kopi', name: 'Kopi', category: 'sample-food' },
  { id: 'sample-grab', name: 'Grab Transport', category: 'sample-transport' },
  { id: 'sample-sp', name: 'SP Group', category: 'sample-utilities' },
  { id: 'sample-employer', name: 'Acme Pte Ltd', category: null },
  { id: 'sample-spotify', name: 'Spotify', category: 'sample-shopping' },
];
let settings = {
  baseCurrency: 'SGD', budgetSyncId: 'sample-budget', appearance: DEFAULT_APPEARANCE,
  hiddenHomeAccounts: [] as string[], defaultEmailAccountId: '', webhookSecret: 'sample-only',
  experimental: { ...DEFAULT_EXPERIMENTAL_FEATURES, milesTracker: true },
};
let mockMilesPools: MilesPoolRecord[] = [
  {
    id: 'sample-kf',
    name: 'KrisFlyer',
    preset: 'krisflyer',
    kind: 'airline',
    unit_label: 'miles',
    ratio_points: 1,
    ratio_miles: 1,
    transfer_block_points: 0,
    transfer_fee_sgd: 0,
    cards_note: '',
    expiry_rule: '3 years from end of month earned',
    next_expiry_date: '2027-01-31',
    next_expiry_points: 8500,
    balance: 42500,
    sort_order: 0,
    last_checked_at: '2026-12-01',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'sample-citi-pts',
    name: 'Citi Rewards',
    preset: 'citi_rewards',
    kind: 'bank_points',
    unit_label: 'pts',
    ratio_points: 2.5,
    ratio_miles: 1,
    transfer_block_points: 25000,
    transfer_fee_sgd: 27.25,
    cards_note: '',
    expiry_rule: '5 years from card anniversary',
    next_expiry_date: null,
    next_expiry_points: null,
    balance: 31250,
    sort_order: 1,
    last_checked_at: '2026-12-04',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-04T00:00:00Z',
  },
  {
    id: 'sample-dbs-pts',
    name: 'DBS Points',
    preset: 'dbs_points',
    kind: 'bank_points',
    unit_label: 'pts',
    ratio_points: 1,
    ratio_miles: 2,
    transfer_block_points: 5000,
    transfer_fee_sgd: 27.25,
    cards_note: '',
    expiry_rule: '1 year (WWMC) · No expiry (Altitude)',
    next_expiry_date: null,
    next_expiry_points: null,
    balance: 8400,
    sort_order: 2,
    last_checked_at: '2026-12-05',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
  },
  {
    id: 'sample-uob-pts',
    name: 'UOB UNI$',
    preset: 'uob_unidollar',
    kind: 'bank_points',
    unit_label: 'UNI$',
    ratio_points: 1,
    ratio_miles: 2,
    transfer_block_points: 5000,
    transfer_fee_sgd: 25,
    cards_note: '',
    expiry_rule: '2 years from end of quarter earned',
    next_expiry_date: null,
    next_expiry_points: null,
    balance: 4100,
    sort_order: 3,
    last_checked_at: '2026-12-03',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-03T00:00:00Z',
  },
];
let mockMilesEntries: MilesEntryRecord[] = [
  {
    id: 'sample-me-1',
    pool_id: 'sample-dbs-pts',
    kind: 'checkin',
    delta_points: 1400,
    balance_after: 8400,
    equivalent_miles: 2800,
    entry_date: '2026-12-05',
    note: 'Monthly statement check-in',
    fee_sgd: null,
    transfer_group_id: null,
    counterparty_pool_name: null,
    created_at: '2026-12-05T08:00:00Z',
  },
  {
    id: 'sample-me-2',
    pool_id: 'sample-dbs-pts',
    kind: 'transfer_out',
    delta_points: -5000,
    balance_after: 7000,
    equivalent_miles: -10000,
    entry_date: '2026-11-28',
    note: 'Standard 10k block',
    fee_sgd: 27.25,
    transfer_group_id: 'sample-tg-1',
    counterparty_pool_name: 'KrisFlyer',
    created_at: '2026-11-28T09:00:00Z',
  },
  {
    id: 'sample-me-3',
    pool_id: 'sample-kf',
    kind: 'transfer_in',
    delta_points: 10000,
    balance_after: 64500,
    equivalent_miles: 10000,
    entry_date: '2026-11-28',
    note: 'Standard 10k block',
    fee_sgd: null,
    transfer_group_id: 'sample-tg-1',
    counterparty_pool_name: 'DBS Points',
    created_at: '2026-11-28T09:00:00Z',
  },
  {
    id: 'sample-me-4',
    pool_id: 'sample-kf',
    kind: 'redeem',
    delta_points: -22000,
    balance_after: 42500,
    equivalent_miles: -22000,
    entry_date: '2026-12-01',
    note: 'SIN–TYO Economy Saver',
    fee_sgd: 68.4,
    transfer_group_id: null,
    counterparty_pool_name: null,
    created_at: '2026-12-01T10:00:00Z',
  },
];
function buildMockMilesResponse(): MilesResponse {
  const sorted = [...mockMilesPools].sort((a, b) => {
    const ka = a.kind === 'airline' ? 0 : 1;
    const kb = b.kind === 'airline' ? 0 : 1;
    return ka - kb || a.sort_order - b.sort_order;
  });
  const pools = sorted.map((p) => enrichMilesPool(p, sampleDate));
  const poolMap = new Map(pools.map((p) => [p.id, p]));
  const entries: EnrichedMilesEntry[] = [...mockMilesEntries]
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at))
    .map((e) => {
      const p = poolMap.get(e.pool_id);
      return {
        ...e,
        poolName: p?.name ?? 'Pool',
        poolUnitLabel: p?.unit_label ?? 'pts',
        poolKind: p?.kind ?? 'bank_points',
      };
    });
  return { pools, summary: summarizeMiles(pools), entries };
}
const sampleNow = new Date();
function shiftSampleDay(delta: number): string {
  const d = new Date(sampleNow.getFullYear(), sampleNow.getMonth(), sampleNow.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const sampleDate = shiftSampleDay(0);
const sampleMonth = sampleDate.slice(0, 7);
function shiftSampleMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const sampleAvailableMonths = [-3, -2, -1, 0, 1].map((d) => shiftSampleMonth(sampleMonth, d));
const transactions: Array<Record<string, any>> = [
  {
    id: 'sample-split-market',
    account: 'sample-citi',
    accountName: 'Citi Rewards',
    date: sampleDate,
    amount: -18450,
    payee: 'sample-market',
    payeeName: 'Corner Market',
    category: null,
    categoryName: null,
    cleared: true,
    isTransfer: false,
    is_parent: true,
    notes: 'Online order',
    subtransactions: [
      {
        id: 'sample-split-1',
        account: 'sample-citi',
        date: sampleDate,
        amount: -8900,
        payee: 'sample-audio',
        payeeName: 'Sound Lab Official Store',
        category: 'sample-shopping',
        categoryName: 'Shopping',
        notes: 'Online order: Wireless desk speaker (silver) + 1 other item; total after store voucher',
        is_child: true,
        isTransfer: false,
      },
      {
        id: 'sample-split-2',
        account: 'sample-citi',
        date: sampleDate,
        amount: -3200,
        payee: 'sample-bakery',
        payeeName: 'North Bakery',
        category: 'sample-food',
        categoryName: 'Food',
        notes: 'Sourdough country loaf, rye rolls, and almond croissants',
        is_child: true,
        isTransfer: false,
      },
      {
        id: 'sample-split-3',
        account: 'sample-citi',
        date: sampleDate,
        amount: -2450,
        payee: 'sample-home-goods',
        payeeName: 'Harbor Home',
        category: 'sample-shopping',
        categoryName: 'Shopping',
        notes: 'Stoneware mug set (2 pieces, matte cream)',
        is_child: true,
        isTransfer: false,
      },
      {
        id: 'sample-split-4',
        account: 'sample-citi',
        date: sampleDate,
        amount: -1950,
        payee: 'sample-roasters',
        payeeName: 'Tide Roasters',
        category: 'sample-food',
        categoryName: 'Food',
        notes: 'Single-origin whole coffee beans 250g',
        is_child: true,
        isTransfer: false,
      },
      {
        id: 'sample-split-5',
        account: 'sample-citi',
        date: sampleDate,
        amount: -1200,
        payee: 'sample-stationery',
        payeeName: 'Paper Mill Co',
        category: 'sample-shopping',
        categoryName: 'Shopping',
        notes: 'Dot-grid notebook A5 and gel ink refills',
        is_child: true,
        isTransfer: false,
      },
      {
        id: 'sample-split-6',
        account: 'sample-citi',
        date: sampleDate,
        amount: -750,
        payee: 'sample-market',
        payeeName: 'Corner Market',
        category: 'sample-food',
        categoryName: 'Food',
        notes: 'Oat milk carton and green tea bags',
        is_child: true,
        isTransfer: false,
      },
    ],
  },
  {
    id: 'sample-future-rent', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(2), amount: -240000, payee: 'sample-landlord', payeeName: 'Landlord',
    category: 'sample-housing', categoryName: 'Housing', cleared: false, isTransfer: false, notes: 'Scheduled rent',
  },
  {
    id: 'sample-future-fiber', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(5), amount: -4990, payee: 'sample-isp', payeeName: 'Fiber Broadband',
    category: 'sample-utilities', categoryName: 'Utilities', cleared: false, isTransfer: false, notes: '',
  },
  {
    id: 'sample-lunch', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: sampleDate, amount: -39919, payee: 'sample-kopi', payeeName: 'Kopi',
    category: 'sample-food', categoryName: 'Food', cleared: true, isTransfer: false, notes: 'Team lunch',
  },
  {
    id: 'sample-grab-1', account: 'sample-uob-one', accountName: 'UOB One Card',
    date: sampleDate, amount: -1850, payee: 'sample-grab', payeeName: 'Grab Transport',
    category: 'sample-transport', categoryName: 'Transport', cleared: false, isTransfer: false, notes: '',
  },
  {
    id: 'sample-salary', account: 'sample-ocbc', accountName: 'OCBC 360',
    date: shiftSampleDay(-1), amount: 520000, payee: 'sample-employer', payeeName: 'Acme Pte Ltd',
    category: null, categoryName: null, cleared: true, isTransfer: false, notes: 'Monthly salary',
  },
  {
    id: 'sample-sp-bill', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(-1), amount: -14620, payee: 'sample-sp', payeeName: 'SP Group',
    category: 'sample-utilities', categoryName: 'Utilities', cleared: true, isTransfer: false, notes: '',
  },
  {
    id: 'sample-card-pay', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(-3), amount: -50000, payee: null, payeeName: 'Transfer · UOB One Card',
    category: null, categoryName: null, cleared: true, isTransfer: true, transferAccountId: 'sample-uob-one', transfer_id: 'sample-card-pay-in', notes: '',
  },
  {
    id: 'sample-card-pay-in', account: 'sample-uob-one', accountName: 'UOB One Card',
    date: shiftSampleDay(-3), amount: 50000, payee: null, payeeName: 'Transfer · DBS Multiplier',
    category: null, categoryName: null, cleared: true, isTransfer: true, transferAccountId: 'sample-bank', transfer_id: 'sample-card-pay', notes: '',
  },
];

const sampleInboxEvents = [
  {
    id: 'sample-email-1',
    source: 'webhook',
    message_id: 'msg-sample-1',
    sender: 'ibanking.alert@dbs.com',
    subject: 'Card Transaction Alert',
    body_text: 'A transaction of SGD 14.80 was charged to your card at YA KUN KAYA TOAST.',
    received_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    status: 'pending_review' as const,
    parsed: {
      amount: -14.8,
      currency: 'SGD',
      amountBase: -14.8,
      payee: 'Ya Kun Kaya Toast',
      date: sampleDate,
      accountId: 'sample-uob-one',
      categoryId: 'sample-food',
      notes: '',
      confidence: 0.94,
      matchedRuleName: null,
      direction: 'expense' as const,
      accountRef: { fingerprint: 'uob-card-4821', kind: 'card' as const, label: 'UOB card ••4821' },
    },
    confidence: 0.94,
    actual_tx_id: null,
    error: null,
    created_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    processed_at: new Date(Date.now() - 24 * 60 * 1000).toISOString(),
  },
];

const sampleSchedules = [
  {
    id: 'sched-rent',
    name: 'Rent',
    next_date: shiftSampleDay(2),
    completed: false,
    posts_transaction: true,
    payee: null,
    payeeName: 'Landlord',
    account: 'sample-bank',
    accountName: 'DBS Multiplier',
    amount: -240000,
    amountCents: -240000,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(2), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 2,
    status: 'due_soon' as const,
    monthlyEquivalentCents: -240000,
  },
  {
    id: 'sched-sp',
    name: 'SP Utilities',
    next_date: shiftSampleDay(6),
    completed: false,
    posts_transaction: false,
    payee: 'sample-sp',
    payeeName: 'SP Group',
    account: 'sample-bank',
    accountName: 'DBS Multiplier',
    amount: -14500,
    amountCents: -14500,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(6), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 6,
    status: 'due_soon' as const,
    monthlyEquivalentCents: -14500,
  },
  {
    id: 'sched-spotify',
    name: 'Spotify Family',
    next_date: shiftSampleDay(14),
    completed: false,
    posts_transaction: true,
    payee: 'sample-spotify',
    payeeName: 'Spotify',
    account: 'sample-uob-one',
    accountName: 'UOB One Card',
    amount: -1798,
    amountCents: -1798,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(14), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 14,
    status: 'upcoming' as const,
    monthlyEquivalentCents: -1798,
  },
  {
    id: 'sched-salary',
    name: 'Salary',
    next_date: shiftSampleDay(25),
    completed: false,
    posts_transaction: true,
    payee: 'sample-employer',
    payeeName: 'Acme Pte Ltd',
    account: 'sample-ocbc',
    accountName: 'OCBC 360',
    amount: 520000,
    amountCents: 520000,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(25), endMode: 'never' as const, skipWeekend: true, weekendSolveMode: 'before' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 25,
    status: 'upcoming' as const,
    monthlyEquivalentCents: 520000,
  },
];

const budgetMonths = new Map<string, { toBudget: number; categories: Array<{ id: string; budgeted: number; spent: number; balance: number; carryover: boolean }> }>();
function sampleBudget(month: string): BudgetMonthResponse {
  if (!budgetMonths.has(month)) {
    if (month > sampleMonth) {
      // Fresh new month: nothing budgeted yet, one rollover balance, rest empty.
      budgetMonths.set(month, {
        toBudget: 120000,
        categories: [
          { id: 'sample-food', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-transport', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-utilities', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-shopping', budgeted: 0, spent: 0, balance: 22500, carryover: false },
          { id: 'sample-travel', budgeted: 0, spent: 0, balance: 0, carryover: false },
        ],
      });
    } else if (month < sampleMonth) {
      budgetMonths.set(month, {
        toBudget: 0,
        categories: [
          { id: 'sample-food', budgeted: 35000, spent: 34200, balance: 800, carryover: false },
          { id: 'sample-transport', budgeted: 12000, spent: 10850, balance: 1150, carryover: false },
          { id: 'sample-utilities', budgeted: 15000, spent: 14600, balance: 400, carryover: false },
          { id: 'sample-shopping', budgeted: 30000, spent: 21000, balance: 9000, carryover: false },
          { id: 'sample-travel', budgeted: 10000, spent: 0, balance: 10000, carryover: false },
        ],
      });
    } else {
      budgetMonths.set(month, {
        toBudget: 6970,
        categories: [
          { id: 'sample-food', budgeted: 20000, spent: 39919, balance: -15202, carryover: false },
          { id: 'sample-transport', budgeted: 12000, spent: 4230, balance: 7770, carryover: false },
          { id: 'sample-utilities', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-shopping', budgeted: 30000, spent: 7500, balance: 22500, carryover: false },
          { id: 'sample-travel', budgeted: 0, spent: 0, balance: 0, carryover: false },
        ],
      });
    }
  }
  const state = budgetMonths.get(month)!;
  const groups = categoryGroups.map((group) => {
    const rows = group.categories.map((category) => ({ ...state.categories.find((c) => c.id === category.id)!, name: category.name }));
    return { id: group.id, name: group.name, isIncome: false, received: 0, categories: rows,
      budgeted: rows.reduce((sum, c) => sum + c.budgeted, 0), spent: rows.reduce((sum, c) => sum + c.spent, 0), balance: rows.reduce((sum, c) => sum + c.balance, 0) };
  });
  return { month, months: sampleAvailableMonths, toBudget: state.toBudget, groups,
    totalBudgeted: groups.reduce((sum, g) => sum + g.budgeted, 0), totalSpent: groups.reduce((sum, g) => sum + g.spent, 0),
    totalBalance: groups.reduce((sum, g) => sum + g.balance, 0), totalIncome: month > sampleMonth ? 0 : 68970,
    overspentCount: state.categories.filter((c) => c.balance < 0).length };
}

function shellResponse(url: URL, init: RequestInit): Response {
  const route = url.pathname;
  const method = init.method || 'GET';
  if (route === '/api/health') return Response.json({ ok: true, mock: true });
  if (route === '/api/bootstrap') {
    const includeHome = url.searchParams.get('include') === 'home';
    const month = url.searchParams.get('month') || sampleDate.slice(0, 7);
    const p = portfolio();
    const investments = p.totals.marketValueBase;
    const actualCash = accounts.filter((a) => !a.offbudget && !a.closed).reduce((sum, a) => sum + a.workingBalance, 0) / 100;
    const overview: OverviewResponse = {
      baseCurrency: 'SGD', actualConnected: true, budgetName: 'Sample budget', budgetSyncId: 'sample-budget',
      netWorth: { total: actualCash + investments, actualCash, actualOffBudgetUnlinked: 0, investments,
        dayChangeBase: p.totals.dayChangeBase, dayChangePct: p.totals.dayChangePct },
      accounts: accounts.filter((a) => !a.closed).map((a) => ({ ...a, ...(a.id === 'sample-broker' ? { linkedPortfolioValue: investments } : {}) })),
      accountGroups, upcomingSchedules: [], pendingInboxCount: sampleInboxEvents.length, snapshots: [], refreshedAt: new Date().toISOString(),
    };
    return Response.json({
      auth: {
        needsSetup: false, authenticated: true, user: { id: 'sample-user', username: 'Sample' },
        hasPasskeys: false, webAuthnSupportedOrigin: false,
      },
      settings,
      meta: {
        connected: true, budgets, activeBudgetSyncId: 'sample-budget', activeBudgetName: 'Sample budget',
        accounts, categories, categoryGroups, payees,
      },
      pendingCount: sampleInboxEvents.length,
      ...(includeHome
        ? {
            overview,
            budget: sampleBudget(month),
            budgetMonth: month,
            miles: settings.experimental.milesTracker ? buildMockMilesResponse() : null,
          }
        : {}),
    });
  }
  if (route === '/api/auth/status') return Response.json({
    needsSetup: false, authenticated: true, user: { id: 'sample-user', username: 'Sample' },
    hasPasskeys: false, webAuthnSupportedOrigin: false,
  });
  if (route === '/api/settings') {
    if (method === 'PATCH') {
      const patch = JSON.parse(String(init.body));
      settings = {
        ...settings,
        ...patch,
        experimental: patch.experimental ? { ...settings.experimental, ...patch.experimental } : settings.experimental,
      };
    }
    return Response.json(settings);
  }
  if (route === '/api/miles' && method === 'GET') {
    return Response.json(buildMockMilesResponse());
  }
  if (route === '/api/miles/pools' && method === 'POST') {
    const body = JSON.parse(String(init.body));
    const now = new Date().toISOString();
    const id = `sample-pool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const bal = Math.max(0, Number(body.balance) || 0);
    const pool: MilesPoolRecord = {
      id,
      name: String(body.name || 'Pool').trim(),
      preset: body.preset || 'custom',
      kind: body.kind === 'airline' ? 'airline' : 'bank_points',
      unit_label: String(body.unit_label || 'pts').trim(),
      ratio_points: Number(body.ratio_points) || 1,
      ratio_miles: Number(body.ratio_miles) || 1,
      transfer_block_points: body.kind === 'airline' ? 0 : Number(body.transfer_block_points) || 0,
      transfer_fee_sgd: body.kind === 'airline' ? 0 : Number(body.transfer_fee_sgd) || 0,
      cards_note: String(body.cards_note || ''),
      expiry_rule: body.expiry_rule !== undefined ? String(body.expiry_rule) : getMilesPreset(body.preset)?.expiryRule ?? '',
      next_expiry_date: body.next_expiry_date || null,
      next_expiry_points: body.next_expiry_date && body.next_expiry_points != null ? Number(body.next_expiry_points) : null,
      balance: bal,
      sort_order: mockMilesPools.length,
      last_checked_at: bal > 0 ? sampleDate : null,
      created_at: now,
      updated_at: now,
    };
    mockMilesPools.push(pool);
    if (bal > 0) {
      mockMilesEntries.unshift({
        id: `sample-me-${Date.now()}`,
        pool_id: id,
        kind: 'opening',
        delta_points: bal,
        balance_after: bal,
        equivalent_miles: toEquivalentMiles(bal, pool.ratio_points, pool.ratio_miles),
        entry_date: sampleDate,
        note: 'Starting balance',
        fee_sgd: null,
        transfer_group_id: null,
        counterparty_pool_name: null,
        created_at: now,
      });
    }
    return Response.json({ ok: true, id, ...buildMockMilesResponse() }, { status: 201 });
  }
  if (/^\/api\/miles\/pools\/[^/]+$/.test(route) && (method === 'PATCH' || method === 'DELETE')) {
    const id = route.split('/')[4];
    const pool = mockMilesPools.find((p) => p.id === id);
    if (!pool) return Response.json({ error: 'Pool not found' }, { status: 404 });
    if (method === 'DELETE') {
      mockMilesPools = mockMilesPools.filter((p) => p.id !== id);
      mockMilesEntries = mockMilesEntries.filter((e) => e.pool_id !== id);
      return Response.json({ ok: true, ...buildMockMilesResponse() });
    }
    const body = JSON.parse(String(init.body));
    Object.assign(pool, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.unit_label !== undefined ? { unit_label: body.unit_label } : {}),
      ...(body.ratio_points !== undefined ? { ratio_points: Number(body.ratio_points) } : {}),
      ...(body.ratio_miles !== undefined ? { ratio_miles: Number(body.ratio_miles) } : {}),
      ...(body.transfer_block_points !== undefined ? { transfer_block_points: pool.kind === 'airline' ? 0 : Number(body.transfer_block_points) } : {}),
      ...(body.transfer_fee_sgd !== undefined ? { transfer_fee_sgd: pool.kind === 'airline' ? 0 : Number(body.transfer_fee_sgd) } : {}),
      ...(body.cards_note !== undefined ? { cards_note: String(body.cards_note) } : {}),
      ...(body.expiry_rule !== undefined ? { expiry_rule: String(body.expiry_rule) } : {}),
      ...(body.next_expiry_date !== undefined ? { next_expiry_date: body.next_expiry_date || null } : {}),
      ...(body.next_expiry_date === null
        ? { next_expiry_points: null }
        : body.next_expiry_points !== undefined
          ? { next_expiry_points: body.next_expiry_points != null ? Number(body.next_expiry_points) : null }
          : {}),
      updated_at: new Date().toISOString(),
    });
    return Response.json({ ok: true, ...buildMockMilesResponse() });
  }
  if (/^\/api\/miles\/pools\/[^/]+\/checkin$/.test(route) && method === 'POST') {
    const id = route.split('/')[4];
    const pool = mockMilesPools.find((p) => p.id === id);
    if (!pool) return Response.json({ error: 'Pool not found' }, { status: 404 });
    const body = JSON.parse(String(init.body));
    const nextBalance = Math.max(0, Number(body.balance) || 0);
    const delta = Math.round((nextBalance - pool.balance) * 100) / 100;
    const equivDelta = toEquivalentMiles(nextBalance, pool.ratio_points, pool.ratio_miles) - toEquivalentMiles(pool.balance, pool.ratio_points, pool.ratio_miles);
    const now = new Date().toISOString();
    pool.balance = nextBalance;
    pool.last_checked_at = body.date || sampleDate;
    pool.updated_at = now;
    mockMilesEntries.unshift({
      id: `sample-me-${Date.now()}`,
      pool_id: id,
      kind: 'checkin',
      delta_points: delta,
      balance_after: nextBalance,
      equivalent_miles: equivDelta,
      entry_date: body.date || sampleDate,
      note: String(body.note || ''),
      fee_sgd: null,
      transfer_group_id: null,
      counterparty_pool_name: null,
      created_at: now,
    });
    return Response.json({ ok: true, deltaPoints: delta, ...buildMockMilesResponse() });
  }
  if (/^\/api\/miles\/pools\/[^/]+\/redeem$/.test(route) && method === 'POST') {
    const id = route.split('/')[4];
    const pool = mockMilesPools.find((p) => p.id === id);
    if (!pool) return Response.json({ error: 'Pool not found' }, { status: 404 });
    const body = JSON.parse(String(init.body));
    const pts = Number(body.points) || 0;
    if (pts <= 0 || pts > pool.balance) return Response.json({ error: 'Invalid redemption amount' }, { status: 400 });
    const now = new Date().toISOString();
    pool.balance = Math.max(0, Math.round((pool.balance - pts) * 100) / 100);
    pool.updated_at = now;
    mockMilesEntries.unshift({
      id: `sample-me-${Date.now()}`,
      pool_id: id,
      kind: 'redeem',
      delta_points: -pts,
      balance_after: pool.balance,
      equivalent_miles: -toEquivalentMiles(pts, pool.ratio_points, pool.ratio_miles),
      entry_date: body.date || sampleDate,
      note: String(body.note || ''),
      fee_sgd: body.fee_sgd != null ? Number(body.fee_sgd) : null,
      transfer_group_id: null,
      counterparty_pool_name: null,
      created_at: now,
    });
    return Response.json({ ok: true, ...buildMockMilesResponse() });
  }
  if (route === '/api/miles/transfer' && method === 'POST') {
    const body = JSON.parse(String(init.body));
    const from = mockMilesPools.find((p) => p.id === body.fromPoolId);
    const to = mockMilesPools.find((p) => p.id === body.toPoolId);
    if (!from || !to) return Response.json({ error: 'Pool not found' }, { status: 404 });
    const pts = Number(body.points) || 0;
    if (pts <= 0 || pts > from.balance) return Response.json({ error: 'Insufficient points' }, { status: 400 });
    const milesReceived = body.milesReceived != null ? Math.round(Number(body.milesReceived)) : toEquivalentMiles(pts, from.ratio_points, from.ratio_miles);
    const targetDelta = to.kind === 'airline' && to.ratio_points === 1 && to.ratio_miles === 1
      ? milesReceived
      : fromEquivalentMiles(milesReceived, to.ratio_points, to.ratio_miles);
    const now = new Date().toISOString();
    const tg = `sample-tg-${Date.now()}`;
    from.balance = Math.max(0, Math.round((from.balance - pts) * 100) / 100);
    to.balance = Math.round((to.balance + targetDelta) * 100) / 100;
    from.updated_at = now;
    to.updated_at = now;
    mockMilesEntries.unshift(
      {
        id: `sample-me-${Date.now()}-in`,
        pool_id: to.id,
        kind: 'transfer_in',
        delta_points: targetDelta,
        balance_after: to.balance,
        equivalent_miles: milesReceived,
        entry_date: body.date || sampleDate,
        note: String(body.note || ''),
        fee_sgd: null,
        transfer_group_id: tg,
        counterparty_pool_name: from.name,
        created_at: now,
      },
      {
        id: `sample-me-${Date.now()}-out`,
        pool_id: from.id,
        kind: 'transfer_out',
        delta_points: -pts,
        balance_after: from.balance,
        equivalent_miles: -milesReceived,
        entry_date: body.date || sampleDate,
        note: String(body.note || ''),
        fee_sgd: body.fee_sgd != null ? Number(body.fee_sgd) : null,
        transfer_group_id: tg,
        counterparty_pool_name: to.name,
        created_at: now,
      },
    );
    return Response.json({ ok: true, milesReceived, ...buildMockMilesResponse() });
  }
  if (/^\/api\/miles\/entries\/[^/]+$/.test(route) && method === 'DELETE') {
    const id = route.split('/')[4];
    const target = mockMilesEntries.find((e) => e.id === id);
    if (!target) return Response.json({ error: 'Entry not found' }, { status: 404 });
    const group = target.transfer_group_id
      ? mockMilesEntries.filter((e) => e.transfer_group_id === target.transfer_group_id)
      : [target];
    const removeIds = new Set(group.map((g) => g.id));
    for (const item of group) {
      const p = mockMilesPools.find((pool) => pool.id === item.pool_id);
      if (p) p.balance = Math.max(0, Math.round((p.balance - item.delta_points) * 100) / 100);
    }
    mockMilesEntries = mockMilesEntries.filter((e) => !removeIds.has(e.id));
    return Response.json({ ok: true, ...buildMockMilesResponse() });
  }
  const budgetRoute = /^\/api\/budget\/(\d{4}-\d{2})\/(move|batch|categories\/([^/]+))$/.exec(route);
  if (budgetRoute && (method === 'POST' || method === 'PATCH')) {
    const [, month, action, categoryId] = budgetRoute;
    sampleBudget(month);
    const state = budgetMonths.get(month)!;
    const body = JSON.parse(String(init.body));
    if (action === 'batch' && method === 'POST') {
      const updates: Array<{ categoryId: string; budgeted: number }> = Array.isArray(body.updates) ? body.updates : [];
      if (!updates.length) return Response.json({ error: 'No budget changes to save.' }, { status: 400 });
      let updatedCount = 0;
      for (const item of updates) {
        const category = state.categories.find((c) => c.id === item.categoryId);
        if (!category || !Number.isSafeInteger(item.budgeted)) return Response.json({ error: 'Invalid budget update.' }, { status: 400 });
        if (category.budgeted !== item.budgeted) {
          const delta = item.budgeted - category.budgeted;
          category.budgeted = item.budgeted;
          category.balance += delta;
          state.toBudget -= delta;
          updatedCount += 1;
        }
      }
      return Response.json({ ok: true, updatedCount });
    }
    if (action === 'move' && method === 'POST') {
      const from = state.categories.find((c) => c.id === body.fromCategoryId);
      const to = state.categories.find((c) => c.id === body.toCategoryId);
      if (!Number.isSafeInteger(body.amount) || body.amount <= 0 || body.fromCategoryId === body.toCategoryId
        || (body.fromCategoryId && !from) || (body.toCategoryId && !to)) return Response.json({ error: 'Check the transfer details.' }, { status: 400 });
      if (from) { from.budgeted -= body.amount; from.balance -= body.amount; } else state.toBudget -= body.amount;
      if (to) { to.budgeted += body.amount; to.balance += body.amount; } else state.toBudget += body.amount;
    } else {
      const category = state.categories.find((c) => c.id === categoryId);
      if (!category) return Response.json({ error: 'Category unavailable.' }, { status: 404 });
      if (body.budgeted !== undefined) {
        if (!Number.isSafeInteger(body.budgeted)) return Response.json({ error: 'Enter a valid amount.' }, { status: 400 });
        const delta = body.budgeted - category.budgeted;
        category.budgeted = body.budgeted; category.balance += delta; state.toBudget -= delta;
      }
      if (typeof body.carryover === 'boolean') category.carryover = body.carryover;
    }
    return Response.json({ ok: true });
  }
  if (/^\/api\/budget\/categories\/[^/]+$/.test(route) && method === 'PATCH') {
    const category = categories.find((c) => c.id === route.split('/')[4]);
    const name = JSON.parse(String(init.body)).name?.trim();
    if (!category || !name) return Response.json({ error: 'Enter a category name.' }, { status: 400 });
    category.name = name;
    return Response.json({ ok: true });
  }
  if (route === '/api/accounts/order' && method === 'PUT') {
    const body = JSON.parse(String(init.body));
    const ids: string[] = Array.isArray(body.accountIds) ? body.accountIds : [];
    const rank = new Map(ids.map((id, i) => [id, i]));
    accounts.sort((a, b) => {
      const ra = rank.get(a.id);
      const rb = rank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return 0;
    });
    return Response.json({ ok: true });
  }
  if (/^\/api\/accounts\/[^/]+\/transactions\/order$/.test(route) && method === 'PUT') {
    const accountId = route.split('/')[3];
    const body = JSON.parse(String(init.body));
    const date = String(body.date || '');
    const ids: string[] = Array.isArray(body.transactionIds) ? body.transactionIds : [];
    const rank = new Map(ids.map((id, i) => [id, i]));
    transactions.sort((a, b) => {
      if (a.account === accountId && b.account === accountId && a.date === date && b.date === date) {
        const ra = rank.get(a.id);
        const rb = rank.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
      }
      return 0;
    });
    return Response.json({ ok: true });
  }
  if (/^\/api\/accounts\/[^/]+$/.test(route) && method === 'PATCH') {
    const acc = accounts.find((a) => a.id === route.split('/')[3]);
    if (!acc) return Response.json({ error: 'Account not found' }, { status: 404 });
    const body = JSON.parse(String(init.body));
    if (typeof body.name === 'string' && body.name.trim()) acc.name = body.name.trim();
    if (typeof body.offbudget === 'boolean') acc.offbudget = body.offbudget;
    if (body.accountGroupId !== undefined) acc.account_group_id = body.accountGroupId;
    return Response.json({ ok: true });
  }
  if (route === '/api/transactions' && method === 'POST') {
    const body = JSON.parse(String(init.body));
    const acc = accounts.find((a) => a.id === body.accountId);
    const catById = new Map(categories.map((c) => [c.id, c.name]));
    const amountCents = Math.round(Number(body.amount) * 100);
    const subs = Array.isArray(body.subtransactions)
      ? body.subtransactions.map((s: any, idx: number) => ({
          id: `sample-sub-${Date.now()}-${idx}`,
          account: body.accountId,
          date: body.date,
          amount: s.amount,
          payeeName: s.payeeName || body.payee || null,
          category: s.category || null,
          categoryName: s.category ? catById.get(s.category) ?? null : null,
          notes: s.notes || null,
          is_child: true,
          isTransfer: false,
        }))
      : undefined;
    transactions.unshift({
      id: `sample-tx-${Date.now()}`,
      account: body.accountId,
      accountName: acc?.name || 'Account',
      date: body.date,
      amount: amountCents,
      payee: `payee-${Date.now()}`,
      payeeName: body.payee || 'Payee',
      category: subs ? null : body.categoryId || null,
      categoryName: subs ? null : body.categoryId ? catById.get(body.categoryId) ?? null : null,
      cleared: body.cleared ?? true,
      isTransfer: Boolean(body.transferAccountId),
      is_parent: Boolean(subs?.length),
      notes: body.notes || '',
      ...(subs ? { subtransactions: subs } : {}),
    });
    return Response.json({ ok: true, categoryLinkSaved: false }, { status: 201 });
  }
  if (/^\/api\/transactions\/[^/]+$/.test(route) && method === 'PATCH') {
    const id = decodeURIComponent(route.split('/')[3]);
    const target = transactions.find((t) => t.id === id);
    if (!target) return Response.json({ error: 'Transaction not found' }, { status: 404 });
    const body = JSON.parse(String(init.body));
    const ch = body.changes || {};
    const catById = new Map(categories.map((c) => [c.id, c.name]));
    if (ch.amount !== undefined) target.amount = ch.amount;
    if (ch.date !== undefined) target.date = ch.date;
    if (ch.payeeName !== undefined) target.payeeName = ch.payeeName || 'Unknown';
    if (ch.notes !== undefined) target.notes = ch.notes || '';
    if (ch.cleared !== undefined) target.cleared = ch.cleared;
    if (ch.subtransactions === null) {
      target.is_parent = false;
      target.subtransactions = undefined;
      if (ch.category !== undefined) {
        target.category = ch.category;
        target.categoryName = ch.category ? catById.get(ch.category) ?? null : null;
      }
    } else if (Array.isArray(ch.subtransactions)) {
      target.is_parent = true;
      target.category = null;
      target.categoryName = null;
      target.subtransactions = ch.subtransactions.map((s: any, idx: number) => ({
        id: s.id || `sample-sub-${Date.now()}-${idx}`,
        account: target.account,
        date: target.date,
        amount: s.amount,
        payeeName: s.payeeName || target.payeeName,
        category: s.category || null,
        categoryName: s.category ? catById.get(s.category) ?? null : null,
        notes: s.notes || null,
        is_child: true,
        isTransfer: false,
      }));
    } else if (ch.category !== undefined) {
      target.category = ch.category;
      target.categoryName = ch.category ? catById.get(ch.category) ?? null : null;
    }
    return Response.json({ ok: true });
  }
  if (/^\/api\/transactions\/[^/]+$/.test(route) && method === 'DELETE') {
    const id = decodeURIComponent(route.split('/')[3]);
    const target = transactions.find((t) => t.id === id);
    if (!target) return Response.json({ error: 'Transaction not found' }, { status: 404 });
    const removeIds = new Set([id, ...('transfer_id' in target && target.transfer_id ? [target.transfer_id] : [])]);
    for (let i = transactions.length - 1; i >= 0; i--) {
      if (removeIds.has(transactions[i].id)) transactions.splice(i, 1);
    }
    return Response.json({ ok: true });
  }
  // No unhandled API request can fall through to a real backend.
  if (method !== 'GET') return Response.json({ error: 'This action is unavailable with sample data.' }, { status: 400 });
  if (route === '/api/actual/meta') return Response.json({
    connected: true, budgets, activeBudgetSyncId: 'sample-budget', activeBudgetName: 'Sample budget',
    accounts, categories, categoryGroups, payees,
  });
  if (route === '/api/overview') {
    const p = portfolio();
    const investments = p.totals.marketValueBase;
    const actualCash = accounts.filter((a) => !a.offbudget && !a.closed).reduce((sum, a) => sum + a.workingBalance, 0) / 100;
    return Response.json({
      baseCurrency: 'SGD', actualConnected: true, budgetName: 'Sample budget', budgetSyncId: 'sample-budget',
      netWorth: { total: actualCash + investments, actualCash, actualOffBudgetUnlinked: 0, investments,
        dayChangeBase: p.totals.dayChangeBase, dayChangePct: p.totals.dayChangePct },
      accounts: accounts.filter((a) => !a.closed).map((a) => ({ ...a, ...(a.id === 'sample-broker' ? { linkedPortfolioValue: investments } : {}) })),
      accountGroups, upcomingSchedules: [], pendingInboxCount: 0, snapshots: [], refreshedAt: new Date().toISOString(),
    } satisfies OverviewResponse);
  }
  if (route === '/api/budget') {
    return Response.json(sampleBudget(url.searchParams.get('month') || sampleDate.slice(0, 7)));
  }
  if (route === '/api/budget/history') {
    const end = url.searchParams.get('month') || sampleMonth;
    const count = Math.min(12, Math.max(1, Number(url.searchParams.get('count')) || 6));
    const wanted = Array.from({ length: count }, (_, i) => shiftSampleMonth(end, i - (count - 1)));
    const months = wanted.filter((m) => sampleAvailableMonths.includes(m));
    const histCats: Record<string, Array<{ budgeted: number; spent: number; balance: number } | null>> = {};
    months.forEach((m, i) => {
      for (const g of sampleBudget(m).groups) {
        if (g.isIncome) continue;
        for (const cat of g.categories) {
          (histCats[cat.id] ??= Array.from({ length: months.length }, () => null))[i] = {
            budgeted: cat.budgeted,
            spent: cat.spent,
            balance: cat.balance,
          };
        }
      }
    });
    return Response.json({ months, categories: histCats });
  }
  if (/^\/api\/budget\/[^/]+\/categories\/[^/]+\/transactions$/.test(route)) {
    const [, , , month, , categoryId] = route.split('/');
    return Response.json({ transactions: transactions.filter((t) => t.category === categoryId && t.date.startsWith(month)) });
  }
  if (route === '/api/accounts') {
    const investments = portfolio().totals.marketValueBase;
    return Response.json({
      accounts: accounts.map((a) => ({
        ...a,
        autoImport: a.id === 'sample-uob-one',
        links: accountLinks[a.id] ?? [],
        linkedHoldings: holdings.filter((h) => h.actual_account_id === a.id).length,
        ...(a.id === 'sample-broker' ? { linkedPortfolioValue: investments } : {}),
      })),
      groups: accountGroups,
    });
  }
  if (route === '/api/transactions/recent') {
    return Response.json({ transactions: transactions.filter((t) => t.date <= sampleDate) });
  }
  if (/^\/api\/accounts\/[^/]+\/transactions$/.test(route)) {
    const accountId = route.split('/')[3];
    return Response.json({ transactions: transactions.filter((t) => t.account === accountId) });
  }
  if (route === '/api/inbox') return Response.json({ events: sampleInboxEvents, pendingCount: sampleInboxEvents.length });
  if (route === '/api/inbox/summary') return Response.json({ lastReceivedAt: sampleInboxEvents[0]?.received_at ?? null, lastSender: sampleInboxEvents[0]?.sender ?? null, total: sampleInboxEvents.length, pending: sampleInboxEvents.length, imported: 0, senders: [] });
  if (route === '/api/schedules') {
    const monthlyOutflowCents = sampleSchedules.filter((s) => s.amountCents < 0).reduce((sum, s) => sum + Math.abs(s.monthlyEquivalentCents), 0);
    const monthlyInflowCents = sampleSchedules.filter((s) => s.amountCents > 0).reduce((sum, s) => sum + s.monthlyEquivalentCents, 0);
    return Response.json({
      schedules: sampleSchedules,
      summary: {
        activeCount: sampleSchedules.length,
        dueSoonCount: sampleSchedules.filter((s) => s.daysUntilNext !== null && s.daysUntilNext <= 7).length,
        monthlyOutflowCents,
        monthlyInflowCents,
        monthlyNetCents: monthlyInflowCents - monthlyOutflowCents,
      },
    });
  }
  if (route === '/api/email-rules') return Response.json({ rules: [] });
  if (route === '/api/auth/passkeys') return Response.json({ passkeys: [] });
  if (route === '/api/auth/sessions') return Response.json({ sessions: [] });
  if (route === '/api/auth/api-keys') return Response.json({ keys: [] });
  if (route === '/api/notifications/status') return Response.json({
    vapidPublicKey: '', prefs: { enabled: false, emailTransactions: false, emailMode: 'all', scheduledPosted: false }, subscriptions: [],
  });
  return Response.json({ error: 'This action is unavailable with sample data.' }, { status: 404 });
}

export function mockApi(): Plugin {
  return {
    name: 'kopi-sample-api',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace('<title>Kopi</title>', '<title>Kopi · Sample data</title>');
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = Buffer.concat(chunks).toString('utf8');
          const response = await dispatch(req.url, { method: req.method, ...(body ? { body } : {}) });
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          res.setHeader('Cache-Control', 'no-store');
          res.end(await response.text());
        } catch {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Could not update the sample data.' }));
        }
      });
    },
  };
}
