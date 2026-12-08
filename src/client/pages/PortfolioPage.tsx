import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActualAccount,
  AssetType,
  EnrichedHolding,
  EnrichedRsuGrant,
  EnrichedRsuTranche,
  PortfolioResponse,
  RsuSummary,
} from '@shared/types';
import { apiFetch } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { useFinancialValues } from '../lib/valueVisibility';
import { RsuGrantSheet } from '../components/RsuGrantSheet';
import { RsuTrancheSheet } from '../components/RsuTrancheSheet';
import { RsuTransferSheet } from '../components/RsuTransferSheet';
import { RsuSection } from '../components/RsuSection';
import { HoldingSheet } from '../components/portfolio/HoldingSheet';
import { AssetDetailView } from '../components/portfolio/AssetDetailView';
import { PurchaseSheet } from '../components/portfolio/PurchaseSheet';
import { sameInstrument } from '@shared/portfolio';
import { useOverlayHistory } from '../lib/overlayHistory';
import { AddMenu, ChangeModeToggle, HoldingGroups, SortMenu } from '../components/portfolio/HoldingsSection';
import { PortfolioFilterRail, PortfolioHero, RsuOverviewCard, type AllocationSlice } from '../components/portfolio/PortfolioSummary';
import { TYPE_META, type ChangeMode, type HoldingSort, type PortfolioFilter } from '../components/portfolio/format';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Skeleton } from '@client/components/ui/skeleton';
import { Card } from '@client/components/ui/card';
import { Search, X } from 'lucide-react';

interface PortfolioPageProps {
  accounts: ActualAccount[];
  onToast: (msg: string, tone?: 'success' | 'error', privateMessage?: string) => void;
  refreshTrigger: number;
}

const EMPTY_RSU_SUMMARY: RsuSummary = {
  grantCount: 0,
  heldValueBase: 0,
  includedHeldValueBase: 0,
  unvestedGrossValueBase: 0,
  unvestedNetValueBase: 0,
  next12mGrossValueBase: 0,
  next12mNetValueBase: 0,
  nextVest: null,
  upcomingTranches: [],
  byYear: [],
};

const MODE_KEY = 'kopi_invest_change_mode';
const SORT_KEY = 'kopi_invest_sort';
const COLLAPSED_KEY = 'kopi_invest_collapsed_groups';

function readMode(): ChangeMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'all' ? 'all' : 'today';
  } catch {
    return 'today';
  }
}

function readSort(): HoldingSort {
  try {
    const raw = localStorage.getItem(SORT_KEY);
    return raw === 'day' || raw === 'return' || raw === 'name' ? raw : 'value';
  } catch {
    return 'value';
  }
}

function readCollapsed(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function PortfolioPage({ accounts, onToast, refreshTrigger }: PortfolioPageProps) {
  const { formatSignedMoney } = useFinancialValues();
  // After a cold start, open on what was shown last time; load() replaces it moments later.
  const [data, setData] = useState<PortfolioResponse | null>(() => peekLaunchCache<PortfolioResponse>('/api/portfolio')?.data ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<PortfolioFilter>('all');
  const [mode, setModeState] = useState<ChangeMode>(readMode);
  const [sort, setSortState] = useState<HoldingSort>(readSort);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(readCollapsed);
  const [expandedPreview, setExpandedPreview] = useState<Record<string, boolean>>({});
  const railAnchorRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [detail, setDetail] = useState<EnrichedHolding | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const [purchase, setPurchase] = useState<{ open: boolean; holding: EnrichedHolding | null; type: Exclude<AssetType, 'cash'> }>({ open: false, holding: null, type: 'stock' });
  useOverlayHistory(Boolean(detail), () => { setDetail(null); return true; });

  const [holdingSheet, setHoldingSheet] = useState<{ open: boolean; editing: EnrichedHolding | null; type: AssetType }>({
    open: false,
    editing: null,
    type: 'stock',
  });
  const [grantSheet, setGrantSheet] = useState<{ open: boolean; editing: EnrichedRsuGrant | null }>({ open: false, editing: null });
  const [trancheSheet, setTrancheSheet] = useState<{
    open: boolean;
    grant: EnrichedRsuGrant | null;
    tranche: EnrichedRsuTranche | null;
  }>({ open: false, grant: null, tranche: null });
  const [transferSheet, setTransferSheet] = useState<{
    open: boolean;
    grant: EnrichedRsuGrant | null;
    tranche: EnrichedRsuTranche | null;
  }>({ open: false, grant: null, tranche: null });

  const load = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<PortfolioResponse>(`/api/portfolio${forceRefresh ? '?refresh=1' : ''}`);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load portfolio');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(refreshTrigger > 0);
  }, [load, refreshTrigger]);

  const setMode = (m: ChangeMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // per-device preference only
    }
  };

  const setSort = (s: HoldingSort) => {
    setSortState(s);
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {
      // per-device preference only
    }
  };

  const toggleGroup = (type: AssetType) => {
    setCollapsed((prev) => {
      const next = { ...prev, [type]: !prev[type] };
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // per-device preference only
      }
      return next;
    });
  };

  const togglePreview = (type: AssetType) => {
    setExpandedPreview((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const scrollToRailIfPast = () => {
    const anchor = railAnchorRef.current;
    if (!anchor) return;
    if (anchor.getBoundingClientRect().top < 0) {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      anchor.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }
  };

  const chooseFilter = (next: PortfolioFilter) => {
    setFilter(next);
    requestAnimationFrame(scrollToRailIfPast);
  };

  const cur = data?.baseCurrency || 'SGD';
  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));

  const openHolding = (editing: EnrichedHolding | null, type: AssetType = 'stock') => setHoldingSheet({ open: true, editing, type });
  const openPurchase = (holding: EnrichedHolding | null, type: Exclude<AssetType, 'cash'> = 'stock') => setPurchase({ open: true, holding, type: holding && holding.asset_type !== 'cash' ? holding.asset_type : type });
  const openAsset = (holding: EnrichedHolding) => {
    if (holding.asset_type === 'cash') { openHolding(holding, 'cash'); return; }
    setDetail(holding);
    requestAnimationFrame(() => { detailRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' }); detailRef.current?.focus({ preventScroll: true }); });
  };
  const openGrant = (editing: EnrichedRsuGrant | null) => setGrantSheet({ open: true, editing });
  const saved = (refreshPrices: boolean) => (msg: string) => {
    onToast(msg);
    void load(refreshPrices);
  };
  const failed = (msg: string) => onToast(msg, 'error');

  async function handleSyncActual() {
    setSyncing(true);
    try {
      const res = await apiFetch<{ synced: Array<{ accountName: string; deltaCents: number }>; message?: string }>(
        '/api/portfolio/sync-actual',
        { method: 'POST' },
      );
      if (res.synced.length === 0) {
        onToast(res.message || 'Link holdings, cash, or RSUs to an off-budget Actual account first', 'error');
      } else {
        const summary = res.synced
          .map((s) => `${s.accountName} (${s.deltaCents === 0 ? 'up to date' : formatSignedMoney(s.deltaCents / 100, cur)})`)
          .join(', ');
        onToast(`Synced to Actual: ${summary}`, 'success', 'Synced to Actual');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sync failed', 'error');
    } finally {
      setSyncing(false);
    }
  }

  function showRsus() {
    setFilter('rsu');
    requestAnimationFrame(scrollToRailIfPast);
  }

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-28 rounded-3xl" />
        <Skeleton className="h-24 rounded-3xl" />
        <Skeleton className="h-48 rounded-3xl" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="rounded-3xl p-6 text-center">
        <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>{error}</p>
        <Button type="button" onClick={() => void load()} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">Retry</Button>
      </Card>
    );
  }

  const holdings = data?.holdings || [];
  const grants = data?.rsuGrants || [];
  const rsuSummary = data?.rsuSummary || EMPTY_RSU_SUMMARY;
  const byType = data?.totals.byType || { stock: 0, etf: 0, crypto: 0, rsu: 0, cash: 0 };
  const countsByType: Record<keyof typeof TYPE_META, number> = {
    stock: holdings.filter((h) => h.asset_type === 'stock').length,
    etf: holdings.filter((h) => h.asset_type === 'etf').length,
    crypto: holdings.filter((h) => h.asset_type === 'crypto').length,
    cash: holdings.filter((h) => h.asset_type === 'cash').length,
    rsu: grants.length,
  };
  const slices: AllocationSlice[] = (Object.keys(TYPE_META) as Array<keyof typeof TYPE_META>).map((key) => ({
    key,
    value: byType[key] || 0,
    count: countsByType[key],
  }));
  const isEmpty = holdings.length === 0 && grants.length === 0;
  const trimmedQuery = query.trim().toLowerCase();
  const searching = filter !== 'rsu' && trimmedQuery.length > 0;
  const showSearch = filter !== 'rsu' && (holdings.length >= 6 || query.length > 0);

  const visibleHoldings = filter === 'rsu'
    ? []
    : !searching
      ? holdings
      : holdings.filter((h) => {
          if (h.symbol.toLowerCase().includes(trimmedQuery)) return true;
          if ((h.name || '').toLowerCase().includes(trimmedQuery)) return true;
          if (TYPE_META[h.asset_type].label.toLowerCase().includes(trimmedQuery)) return true;
          const accName = h.actual_account_id ? accountMap.get(h.actual_account_id) : undefined;
          return Boolean(accName && accName.toLowerCase().includes(trimmedQuery));
        });

  const scopedHoldings = filter === 'all' ? visibleHoldings : visibleHoldings.filter((h) => h.asset_type === filter);
  const showFullRsuSection = filter === 'rsu' || (filter === 'all' && holdings.length === 0 && grants.length > 0);
  const showCompactRsuCard = filter === 'all' && holdings.length > 0 && grants.length > 0 && !searching;

  const addMenu = (
    <AddMenu
      onAddHolding={() => openPurchase(null, filter === 'etf' ? 'etf' : 'stock')}
      onAddCrypto={() => openPurchase(null, 'crypto')}
      onAddCash={() => openHolding(null, 'cash')}
      onAddRsu={() => openGrant(null)}
      onSync={() => void handleSyncActual()}
      syncing={syncing}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      {detail ? <div ref={detailRef} tabIndex={-1} className="scroll-mt-6 outline-none"><AssetDetailView
        holding={holdings.find((holding) => holding.id === detail.id) || detail}
        positions={holdings.filter((holding) => sameInstrument(holding, holdings.find((current) => current.id === detail.id) || detail))}
        accounts={accounts} baseCurrency={cur} onBack={() => setDetail(null)} onEdit={(holding) => openHolding(holding, holding.asset_type)} onAdd={(holding) => openPurchase(holding)}
      /></div> : <>
      {error && (
        <Card className="rounded-3xl p-4">
          <p className="text-body" style={{ color: 'var(--negative)' }}>Could not refresh portfolio: {error}</p>
          <Button type="button" onClick={() => void load()} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">Retry</Button>
        </Card>
      )}

      <PortfolioHero totals={data?.totals ?? null} baseCurrency={cur} unvestedRsuValue={rsuSummary.unvestedNetValueBase} onShowRsus={showRsus} />

      {!isEmpty && (
        <>
          <div ref={railAnchorRef} className="-mb-5 h-0" aria-hidden="true" />
          <PortfolioFilterRail slices={slices} filter={filter} onFilter={chooseFilter} />
        </>
      )}

      {/* Utility bar: search (when large), change mode, sort, and single Add menu */}
      {(filter !== 'rsu' || grants.length === 0) && (
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          {showSearch && (
            <div className="relative min-w-0 md:max-w-xs md:flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <Input
                ref={searchRef}
                type="text"
                role="searchbox"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter holdings…"
                aria-label="Filter holdings"
                className="h-11 rounded-2xl pl-10 pr-10"
                style={{ backgroundColor: 'var(--bg-surface)' }}
              />
              {query && (
                <Button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear filter"
                  className="absolute right-0.5 top-1/2 flex h-10 min-h-0 w-10 min-w-0 -translate-y-1/2 items-center justify-center rounded-full"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 md:ml-auto md:justify-end">
            {filter !== 'rsu' && holdings.length > 0 ? <ChangeModeToggle value={mode} onChange={setMode} /> : <span />}
            <div className="flex shrink-0 items-center gap-1.5">
              {filter !== 'rsu' && holdings.length > 1 && <SortMenu value={sort} onChange={setSort} />}
              {addMenu}
            </div>
          </div>
        </div>
      )}

      {isEmpty ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl px-6 py-8 text-center" style={{ backgroundColor: 'var(--bg-surface)' }}>
          <p className="text-heading">Nothing tracked yet</p>
          <p className="text-body" style={{ color: 'var(--text-muted)' }}>
            Add stocks, ETFs and crypto (e.g. D05.SI, VWRA.L, BTC), cash sitting in a brokerage, or RSU grants. Everything is valued live in {cur}.
          </p>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <Button type="button" variant="default" onClick={() => openPurchase(null, 'stock')} className="h-11 rounded-full px-5 text-label">
              Add stock
            </Button>
            <Button type="button" variant="secondary" onClick={() => openHolding(null, 'cash')} className="h-11 rounded-full px-5 text-label">
              Add cash
            </Button>
            <Button type="button" variant="secondary" onClick={() => openGrant(null)} className="h-11 rounded-full px-5 text-label">
              Add RSU grant
            </Button>
          </div>
        </div>
      ) : searching && scopedHoldings.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-3xl p-6 text-center" style={{ backgroundColor: 'var(--bg-surface)' }}>
          <p className="text-body" style={{ color: 'var(--text-muted)' }}>
            No holdings match “{query.trim()}”.
          </p>
          <Button type="button" variant="secondary" onClick={() => setQuery('')} className="mt-1 h-10 rounded-full px-4 text-label">
            Clear filter
          </Button>
        </div>
      ) : (
        filter !== 'all' &&
        filter !== 'rsu' &&
        !holdings.some((h) => h.asset_type === filter) && (
          <p className="rounded-3xl p-6 text-center text-body" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
            No {TYPE_META[filter].label.toLowerCase()} yet.
          </p>
        )
      )}

      <HoldingGroups
        holdings={visibleHoldings}
        byType={byType}
        filter={filter}
        mode={mode}
        sort={sort}
        searching={searching}
        hasRsuCard={showCompactRsuCard}
        collapsed={collapsed}
        onToggleGroup={toggleGroup}
        expandedPreview={expandedPreview}
        onTogglePreview={togglePreview}
        baseCurrency={cur}
        accountMap={accountMap}
        onOpen={openAsset}
      />

      {showCompactRsuCard && (
        <RsuOverviewCard summary={rsuSummary} baseCurrency={cur} onOpen={showRsus} />
      )}

      {showFullRsuSection && (
        <RsuSection
          grants={grants}
          summary={rsuSummary}
          baseCurrency={cur}
          accountMap={accountMap}
          headerAction={filter === 'rsu' ? addMenu : undefined}
          onAddGrant={() => openGrant(null)}
          onEditGrant={(g) => openGrant(g)}
          onAddTranche={(grant) => setTrancheSheet({ open: true, grant, tranche: null })}
          onEditTranche={(grant, tranche) => setTrancheSheet({ open: true, grant, tranche })}
          onTransferGrant={(grant) => setTransferSheet({ open: true, grant, tranche: null })}
        />
      )}
      </>}

      <PurchaseSheet open={purchase.open} onClose={() => setPurchase((current) => ({ ...current, open: false }))}
        holdings={holdings} initialHolding={purchase.holding} initialType={purchase.type} accounts={accounts}
        onRefresh={() => void load()} onSaved={(result) => { onToast(result.addedToExisting ? 'Purchase added to holding' : 'Holding added'); void load(true); }} />

      <HoldingSheet
        open={holdingSheet.open}
        onClose={() => setHoldingSheet((p) => ({ ...p, open: false }))}
        editing={holdingSheet.editing}
        initialType={holdingSheet.type}
        baseCurrency={cur}
        accounts={accounts}
        onSaved={saved(true)}
        onError={failed}
      />

      <RsuGrantSheet
        open={grantSheet.open}
        onClose={() => setGrantSheet((p) => ({ ...p, open: false }))}
        editing={grantSheet.editing}
        accounts={accounts}
        onSaved={saved(true)}
        onError={failed}
      />

      <RsuTrancheSheet
        open={trancheSheet.open}
        onClose={() => setTrancheSheet((p) => ({ ...p, open: false }))}
        grant={trancheSheet.grant}
        tranche={trancheSheet.tranche}
        baseCurrency={cur}
        onSaved={saved(false)}
        onError={failed}
        onTransfer={(grant, tranche) => {
          setTrancheSheet((p) => ({ ...p, open: false }));
          setTransferSheet({ open: true, grant, tranche });
        }}
      />

      <RsuTransferSheet
        open={transferSheet.open}
        onClose={() => setTransferSheet((p) => ({ ...p, open: false }))}
        grant={transferSheet.grant}
        tranche={transferSheet.tranche}
        holdings={holdings}
        accounts={accounts}
        baseCurrency={cur}
        onTransferred={(res, accountName) => {
          const dest = accountName ? ` to ${accountName}` : ' to Stocks';
          const qtyNote = res.addedToExisting ? ` (${res.quantity} sh total)` : '';
          onToast(`Transferred ${res.transferredUnits} ${res.symbol}${dest}${qtyNote}`);
          void load(true);
        }}
      />
    </div>
  );
}
