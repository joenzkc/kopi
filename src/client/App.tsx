import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarClock, Check, ChevronLeft, House, Landmark, LineChart, ListOrdered, Pen, PiggyBank, Plane, Plus, RefreshCw, Settings, UserRound } from 'lucide-react';
import { DEFAULT_EXPERIMENTAL_FEATURES } from '@shared/defaults';
import type { ActualAccount, ActualBudget, ActualCategory, ActualCategoryGroup, ActualPayee, Appearance, BootstrapResponse, ExperimentalFeatures } from '@shared/types';
import { ApiError, apiFetch } from './lib/api';
import { fetchBootstrap } from './lib/bootstrap';
import { SESSION_ENDED, isRememberedSignedIn, peekLaunchCache, rememberSignedIn } from './lib/launchCache';
import { applyAppearance, loadCachedAppearance } from './lib/theme';
import { invalidateRecent } from './lib/recent';
import { categoryTransactionCache } from './lib/categoryTransactionCache';
import { listenToPageHistory, pushPageHistory } from './lib/overlayHistory';
import { usePwaKeyboard } from './lib/useVirtualKeyboard';
import { HomePage, type AppTab, type HomeBootstrapState } from './pages/HomePage';
import type { FlowRequest } from './components/TransactionFlow';
import { ValueVisibilityButton } from './components/ValueVisibilityButton';
import { PullToRefresh } from './components/PullToRefresh';
import { Button } from '@client/components/ui/button';
import { Toggle } from '@client/components/ui/toggle';
import { Badge } from '@client/components/ui/badge';
import { Skeleton } from '@client/components/ui/skeleton';
import { Spinner } from '@client/components/ui/spinner';
import type { ToastMessage, ToastAction } from '@client/components/ui/toast';

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const ActivityPage = lazy(() => import('./pages/ActivityPage').then((m) => ({ default: m.ActivityPage })));
const BudgetPage = lazy(() => import('./pages/BudgetPage').then((m) => ({ default: m.BudgetPage })));
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage').then((m) => ({ default: m.PortfolioPage })));
const SchedulesPage = lazy(() => import('./pages/SchedulesPage').then((m) => ({ default: m.SchedulesPage })));
const MilesPage = lazy(() => import('./pages/MilesPage').then((m) => ({ default: m.MilesPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AccountPage = lazy(() => import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })));
const loadTransactionFlow = () => import('./components/TransactionFlow').then((m) => ({ default: m.TransactionFlow }));
const TransactionFlow = lazy(loadTransactionFlow);
const Toaster = lazy(() => import('@client/components/ui/toast').then((m) => ({ default: m.Toaster })));

interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  user: { id: string; username: string } | null;
  hasPasskeys: boolean;
  webAuthnSupportedOrigin: boolean;
}

interface ActualMeta {
  connected: boolean;
  budgets: ActualBudget[];
  activeBudgetName?: string | null;
  activeBudgetSyncId?: string;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  categoryGroups: ActualCategoryGroup[];
  payees: ActualPayee[];
}

type KopiSettings = {
  baseCurrency: string;
  appearance?: Appearance;
  hiddenHomeAccounts?: string[];
  experimental?: ExperimentalFeatures;
};

const SIGNED_OUT: AuthStatus = { needsSetup: false, authenticated: false, user: null, hasPasskeys: false, webAuthnSupportedOrigin: false };

/** What Kopi assumes on open when it was signed in last time, so it can show the app at once; /api/auth/status
 *  confirms (or ends) it a moment later and fills in the rest. */
const REMEMBERED_AUTH: AuthStatus = { ...SIGNED_OUT, authenticated: true };

/** The last metadata seen, for the first render after a cold start (see lib/launchCache). */
const launchMeta = peekLaunchCache<ActualMeta>('/api/actual/meta');
const launchSettings = peekLaunchCache<KopiSettings>('/api/settings');
const launchPending = peekLaunchCache<{ pendingCount: number }>('/api/inbox?status=pending_review');

type NavItem = { id: AppTab; label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> };

const HOME: NavItem = { id: 'home', label: 'Home', icon: House };
const ACTIVITY: NavItem = { id: 'activity', label: 'Activity', icon: ListOrdered };
const BUDGET: NavItem = { id: 'budget', label: 'Budget', icon: PiggyBank };
const ACCOUNTS: NavItem = { id: 'accounts', label: 'Accounts', icon: Landmark };
const INVEST: NavItem = { id: 'invest', label: 'Invest', icon: LineChart };
const BILLS: NavItem = { id: 'bills', label: 'Bills', icon: CalendarClock };
const MILES: NavItem = { id: 'miles', label: 'Miles', icon: Plane };
const SETTINGS: NavItem = { id: 'settings', label: 'Settings', icon: Settings };

/** Desktop sidebar shows everything; the phone pill keeps 4 tabs + Add (Bills and experimental Miles live on Home). */
const BASE_SIDEBAR_NAV: NavItem[] = [HOME, ACTIVITY, BUDGET, ACCOUNTS, INVEST, BILLS, SETTINGS];
const MOBILE_NAV: Array<NavItem | null> = [HOME, ACTIVITY, null, BUDGET, INVEST];

const TITLES: Record<AppTab, string> = {
  home: 'Home',
  activity: 'Activity',
  budget: 'Budget',
  accounts: 'Accounts',
  invest: 'Invest',
  bills: 'Bills',
  miles: 'Miles',
  settings: 'Settings',
  account: 'Account',
};

/** Max width of each page's header and content. Pages with a desktop side rail grow to 90rem on xl screens. */
const PAGE_WIDTH: Record<AppTab, string> = {
  home: 'max-w-3xl xl:max-w-[90rem]',
  activity: 'max-w-3xl xl:max-w-[90rem]',
  budget: 'max-w-3xl xl:max-w-[90rem]',
  accounts: 'max-w-3xl xl:max-w-[90rem]',
  invest: 'max-w-3xl xl:max-w-[90rem]',
  bills: 'max-w-3xl xl:max-w-[90rem]',
  miles: 'max-w-3xl xl:max-w-[90rem]',
  settings: 'max-w-3xl',
  account: 'max-w-3xl xl:max-w-[90rem]',
};

const VALID_TABS = new Set<AppTab>(['home', 'activity', 'budget', 'accounts', 'invest', 'bills', 'miles', 'settings']);

type AccountLocation = { id: string; from: AppTab };

function readLocation(): { tab: AppTab; account: AccountLocation | null } {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const id = params.get('account');
  if (tab === 'account' && id) {
    const from = params.get('from') as AppTab;
    return { tab, account: { id, from: VALID_TABS.has(from) ? from : 'home' } };
  }
  return { tab: tab && VALID_TABS.has(tab as AppTab) ? tab as AppTab : 'home', account: null };
}

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(() => (isRememberedSignedIn() ? REMEMBERED_AUTH : null));
  const [initialLocation] = useState(readLocation);
  const [tab, setTab] = useState<AppTab>(initialLocation.tab);
  const [meta, setMeta] = useState<ActualMeta>(() =>
    launchMeta
      ? { ...launchMeta.data, categoryGroups: launchMeta.data.categoryGroups || [] }
      : { connected: false, budgets: [], accounts: [], categories: [], categoryGroups: [], payees: [] },
  );
  const [baseCurrency, setBaseCurrency] = useState(() => launchSettings?.data.baseCurrency || 'SGD');
  const [appearance, setAppearance] = useState<Appearance>(() => loadCachedAppearance());
  const [hiddenHomeAccounts, setHiddenHomeAccounts] = useState<string[]>(() => launchSettings?.data.hiddenHomeAccounts || []);
  const [experimental, setExperimental] = useState<ExperimentalFeatures>(
    () => ({ ...DEFAULT_EXPERIMENTAL_FEATURES, ...launchSettings?.data.experimental }),
  );
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [dataVersion, setDataVersion] = useState(0);
  const [pendingCount, setPendingCount] = useState(() => launchPending?.data.pendingCount ?? 0);
  const [flow, setFlow] = useState<FlowRequest | null>(null);
  const [flowKey, setFlowKey] = useState(0);
  // The account whose history the Account page shows, and the tab its back link returns to.
  const [account, setAccount] = useState<AccountLocation | null>(initialLocation.account);
  // A bill to open on the Bills page (tapped in Home's Coming up); nonce lets the same bill open twice.
  const [billRequest, setBillRequest] = useState<{ id: string; nonce: number } | null>(null);
  // Accounts page edit mode; the toggle sits in the page header next to the eye button.
  const [accountsEditing, setAccountsEditing] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [toasterMounted, setToasterMounted] = useState(false);
  const [bootstrapHome, setBootstrapHome] = useState<HomeBootstrapState | undefined>(() =>
    initialLocation.tab === 'home' ? { status: 'pending' } : undefined,
  );
  // Distinguishes a first load from saved data when checking the connection.
  const [syncedAt, setSyncedAt] = useState<number | null>(() => launchMeta?.at ?? null);
  // The last sync failed outright (no signal, server down): what's shown is from `syncedAt`.
  const [unreachable, setUnreachable] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  usePwaKeyboard();

  // --- appearance ---
  useEffect(() => {
    applyAppearance(appearance);
    if (!appearance.followSystem || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyAppearance(appearance);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [appearance]);

  // The toast on screen, kept in a ref too so replacing or expiring it can tell its action that the chance to
  // press it has passed (a pending delete then goes through).
  const toastRef = useRef<ToastMessage | null>(null);
  const replaceToast = useCallback((next: ToastMessage | null) => {
    const prev = toastRef.current;
    toastRef.current = next;
    if (next) setToasterMounted(true);
    setToast(next);
    if (prev && prev !== next) prev.action?.onLapse?.();
  }, []);

  const showToast = useCallback((msg: string, tone: 'success' | 'error' = 'success', privateMessage?: string, action?: ToastAction) => {
    const notification = { msg, tone, privateMessage, action };
    replaceToast(notification);
    const expire = () => {
      if (toastRef.current !== notification) return;
      // Don't pull an Undo button out from under keyboard focus; wait until focus moves on.
      if (document.activeElement?.closest('[data-slot="toast"]')) {
        setTimeout(expire, 1000);
        return;
      }
      replaceToast(null);
    };
    setTimeout(expire, action ? 5000 : 3400);
  }, [replaceToast]);

  // Leaving the app ends any Undo window now, while the page can still send the request; a suspended timer
  // could otherwise hold a delete until the app is next opened.
  useEffect(() => {
    const settle = () => {
      if (document.visibilityState === 'hidden' && toastRef.current?.action?.onLapse) replaceToast(null);
    };
    document.addEventListener('visibilitychange', settle);
    window.addEventListener('pagehide', settle);
    return () => {
      document.removeEventListener('visibilitychange', settle);
      window.removeEventListener('pagehide', settle);
    };
  }, [replaceToast]);

  const changeAppearance = useCallback(
    (next: Appearance) => {
      setAppearance(next);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        apiFetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ appearance: next }) }).catch((err) =>
          showToast(err instanceof Error ? `Couldn't save appearance: ${err.message}` : "Couldn't save appearance", 'error'),
        );
      }, 500);
    },
    [showToast],
  );

  const setAccountOnHome = useCallback(
    (accountId: string, show: boolean) => {
      const prev = hiddenHomeAccounts;
      const next = show ? prev.filter((id) => id !== accountId) : [...new Set([...prev, accountId])];
      setHiddenHomeAccounts(next);
      apiFetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ hiddenHomeAccounts: next }) }).catch((err) => {
        setHiddenHomeAccounts(prev);
        showToast(err instanceof Error ? `Couldn't save: ${err.message}` : "Couldn't save", 'error');
      });
    },
    [hiddenHomeAccounts, showToast],
  );

  const changeExperimental = useCallback(
    (patch: Partial<ExperimentalFeatures>) => {
      const prev = experimental;
      const next: ExperimentalFeatures = { ...prev, ...patch };
      setExperimental(next);
      apiFetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ experimental: patch }) })
        .then(() => {
          if (patch.milesTracker !== undefined) {
            showToast(patch.milesTracker ? 'Miles tracker enabled' : 'Miles tracker hidden');
          }
        })
        .catch((err) => {
          setExperimental(prev);
          showToast(err instanceof Error ? `Couldn't save: ${err.message}` : "Couldn't save", 'error');
        });
    },
    [experimental, showToast],
  );

  // --- data ---
  const loadAuth = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatus>('/api/auth/status');
      rememberSignedIn(status.authenticated);
      setAuth(status);
    } catch {
      // No answer (offline, server down). Stay on saved data if previously signed in;
      // otherwise there's nothing to show but sign-in.
      if (!isRememberedSignedIn()) setAuth(SIGNED_OUT);
    }
  }, []);

  // Any API call that finds the session gone (it already wiped the saved data): back to sign-in, with the real
  // sign-in options from the server.
  useEffect(() => {
    const ended = () => {
      setAuth((prev) => ({ ...(prev ?? SIGNED_OUT), authenticated: false, user: null }));
      void loadAuth();
    };
    window.addEventListener(SESSION_ENDED, ended);
    return () => window.removeEventListener(SESSION_ENDED, ended);
  }, [loadAuth]);

  const loadMeta = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([apiFetch<ActualMeta>('/api/actual/meta'), apiFetch<KopiSettings>('/api/settings')]);
      setMeta({ ...m, categoryGroups: m.categoryGroups || [] });
      setSyncedAt(Date.now());
      setUnreachable(false);
      setBaseCurrency(s.baseCurrency || 'SGD');
      if (s.appearance) setAppearance(s.appearance);
      setHiddenHomeAccounts(s.hiddenHomeAccounts || []);
      if (s.experimental) setExperimental({ ...DEFAULT_EXPERIMENTAL_FEATURES, ...s.experimental });
    } catch {
      // Signed out: the session handler takes over. Otherwise show the offline indicator.
      setUnreachable(true);
    }
  }, []);

  const loadPending = useCallback(async () => {
    try {
      const res = await apiFetch<{ pendingCount: number }>('/api/inbox?status=pending_review');
      setPendingCount(res.pendingCount);
    } catch {
      // ignore
    }
  }, []);

  const applyBootstrapPayload = useCallback((data: BootstrapResponse, includeHome: boolean) => {
    setAuth(data.auth);
    if (!data.auth.authenticated) return;
    if (data.meta) {
      setMeta({ ...data.meta, categoryGroups: data.meta.categoryGroups || [] });
      setSyncedAt(Date.now());
      setUnreachable(false);
    } else if (data.overview) {
      // Seed header title, connection state, and accounts from overview immediately while full meta hydrates.
      setMeta((prev) => ({
        ...prev,
        connected: data.overview!.actualConnected,
        activeBudgetName: data.overview!.budgetName ?? prev.activeBudgetName,
        activeBudgetSyncId: data.overview!.budgetSyncId ?? prev.activeBudgetSyncId,
        accounts: data.overview!.accounts.length > 0 ? data.overview!.accounts : prev.accounts,
      }));
      setSyncedAt(Date.now());
      setUnreachable(false);
    }
    if (data.settings) {
      setBaseCurrency(data.settings.baseCurrency || 'SGD');
      if (data.settings.appearance) setAppearance(data.settings.appearance);
      setHiddenHomeAccounts(data.settings.hiddenHomeAccounts || []);
      if (data.settings.experimental) setExperimental({ ...DEFAULT_EXPERIMENTAL_FEATURES, ...data.settings.experimental });
    }
    if (typeof data.pendingCount === 'number') {
      setPendingCount(data.pendingCount);
    }
    if (includeHome && data.overview) {
      setBootstrapHome({
        status: 'ready',
        overview: data.overview,
        budget: data.budget,
        miles: data.miles,
      });
    }
  }, []);

  const metaHydratedRef = useRef(false);
  const metaHydratingRef = useRef(false);
  const ensureBackgroundMeta = useCallback(() => {
    if (metaHydratedRef.current || metaHydratingRef.current) return;
    metaHydratingRef.current = true;
    void apiFetch<ActualMeta>('/api/actual/meta')
      .then((m) => {
        metaHydratedRef.current = true;
        setMeta({ ...m, categoryGroups: m.categoryGroups || [] });
        setSyncedAt(Date.now());
        setUnreachable(false);
      })
      .catch(() => undefined)
      .finally(() => {
        metaHydratingRef.current = false;
      });
  }, []);

  const loadBootstrap = useCallback(async (includeHome: boolean) => {
    const onSavedData = !launched.current && isRememberedSignedIn() && launchMeta !== null;
    launched.current = true;
    if (onSavedData) {
      setSyncing(true);
      setSpinning(true);
    }
    try {
      const data = await fetchBootstrap(includeHome);
      if (data.meta) metaHydratedRef.current = true;
      applyBootstrapPayload(data, includeHome);
    } catch (err) {
      // Rolling deploy fallback: if the server doesn't expose /api/bootstrap yet, use the legacy endpoints.
      if (err instanceof ApiError && err.status === 404) {
        if (includeHome) setBootstrapHome({ status: 'fallback' });
        await loadAuth();
        if (isRememberedSignedIn()) {
          await Promise.all([loadMeta(), loadPending()]);
        }
        return;
      }
      // No answer (offline, server down). Stay on saved data if previously signed in;
      // otherwise there's nothing to show but sign-in.
      if (!isRememberedSignedIn()) {
        setAuth(SIGNED_OUT);
      } else {
        setUnreachable(true);
        if (includeHome) {
          setBootstrapHome((prev) =>
            prev?.status === 'pending'
              ? { status: 'ready', error: err instanceof Error ? err.message : 'Could not reach Kopi' }
              : prev,
          );
        }
      }
    } finally {
      if (onSavedData) setSyncing(false);
    }
  }, [applyBootstrapPayload, loadAuth, loadMeta, loadPending]);

  // The first sync after opening onto saved data spins the header's refresh icon.
  const launched = useRef(false);
  useEffect(() => {
    void loadBootstrap(initialLocation.tab === 'home');
  }, [initialLocation.tab, loadBootstrap]);

  // Push can go missing on a device between opens (iOS drops web apps' subscriptions, e.g. around updates), so each
  // open checks it once things have settled, and asks for a tap only if iOS won't resubscribe without one.
  useEffect(() => {
    if (!auth?.authenticated) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void import('./lib/push').then(({ repairPushSubscription }) =>
        repairPushSubscription().then((repair) => {
          if (cancelled || repair.result !== 'needs-tap') return;
          showToast('Notifications stopped on this device', 'success', undefined, {
            label: 'Turn on',
            onClick: () => {
              repair
                .retry()
                .then(() => showToast('Notifications are back on'))
                .catch(() => showToast("Couldn't turn notifications on. Try Settings > Notifications", 'error'));
            },
          });
        }),
      );
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [auth?.authenticated, showToast]);

  const handleChanged = useCallback(
    (message: string) => {
      invalidateRecent();
      setDataVersion((v) => v + 1);
      void loadPending();
      void loadMeta();
      if (message) showToast(message);
    },
    [loadPending, loadMeta, showToast],
  );

  // Where the phone nav's pill last sat, so it can wait there (faded) while a page outside the bar is open.
  const lastNavIndex = useRef(0);

  // Remembers where Settings was opened from, so the profile button can toggle back to it.
  const beforeSettings = useRef<AppTab>('home');

  // Tabs stay mounted once visited (hidden with display:none), so switching is instant instead of
  // remounting into a loading skeleton; each tab keeps its own scroll position.
  const [visited, setVisited] = useState<ReadonlySet<AppTab>>(() => new Set([tab]));
  const scrollByTab = useRef<Partial<Record<AppTab, number>>>({});
  const tabRef = useRef(tab);
  const accountRef = useRef(account);
  accountRef.current = account;

  const applyTab = useCallback((t: AppTab) => {
    const prev = tabRef.current;
    if (t === prev) {
      window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    scrollByTab.current[prev] = window.scrollY;
    if (t === 'settings') beforeSettings.current = prev;
    if (prev === 'accounts') setAccountsEditing(false);
    tabRef.current = t;
    if (t !== 'home') ensureBackgroundMeta();
    setVisited((v) => (v.has(t) ? v : new Set(v).add(t)));
    setTab(t);
  }, [ensureBackgroundMeta]);

  const navigate = useCallback((t: AppTab, nextAccount?: AccountLocation) => {
    if (t === 'account') nextAccount ??= account ?? undefined;
    if (t === 'account' && !nextAccount) return;
    if (t !== tabRef.current || (nextAccount && nextAccount.id !== new URLSearchParams(window.location.search).get('account'))) {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', t);
      url.searchParams.delete('account');
      url.searchParams.delete('from');
      if (nextAccount) {
        url.searchParams.set('account', nextAccount.id);
        url.searchParams.set('from', nextAccount.from);
        setAccount(nextAccount);
        accountRef.current = nextAccount;
      }
      pushPageHistory({ ...window.history.state, kopiNavigation: true }, url);
    }
    applyTab(t);
  }, [applyTab, account]);

  useEffect(() => {
    return listenToPageHistory(() => {
      const location = readLocation();
      const currentAccount = tabRef.current === 'account' ? accountRef.current : null;
      if (location.tab === tabRef.current && location.account?.id === currentAccount?.id && location.account?.from === currentAccount?.from) return;
      if (location.account) {
        accountRef.current = location.account;
        setAccount(location.account);
      }
      applyTab(location.tab);
    });
  }, [applyTab]);

  useLayoutEffect(() => {
    window.scrollTo({ top: scrollByTab.current[tab] ?? 0 });
  }, [tab]);

  const refreshAll = useCallback(async () => {
    categoryTransactionCache.invalidate();
    setRefreshTrigger((n) => n + 1);
    invalidateRecent();
    setDataVersion((v) => v + 1);
    await Promise.all([loadPending(), loadMeta()]);
  }, [loadPending, loadMeta]);

  // The header's refresh button spins while its sync runs (pull-to-refresh has its own spinner). It keeps turning
  // to the end of its current lap once the sync is done, so it never snaps back mid-turn.
  const [syncing, setSyncing] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const syncFromHeader = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    setSpinning(true);
    const started = Date.now();
    try {
      await refreshAll();
    } finally {
      await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - started))));
      setSyncing(false);
    }
  }, [syncing, refreshAll]);

  // Handle tap on a Web Push notification while Kopi is already open
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; tab?: string } | null;
      if (data?.type === 'kopi:navigate' && data.tab && VALID_TABS.has(data.tab as AppTab)) {
        navigate(data.tab as AppTab);
        categoryTransactionCache.invalidate();
        invalidateRecent();
        setDataVersion((v) => v + 1);
        void loadPending();
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate, loadPending]);

  const toggleSettings = useCallback(() => {
    navigate(tab === 'settings' ? beforeSettings.current : 'settings');
  }, [navigate, tab]);

  const openAccount = useCallback(
    (id: string) => {
      const from = tabRef.current;
      scrollByTab.current.account = 0;
      const previous = readLocation().account;
      navigate('account', { id, from: from === 'account' ? previous?.from ?? 'home' : from });
    },
    [navigate],
  );

  const openBill = useCallback(
    (id: string) => {
      setBillRequest({ id, nonce: Date.now() });
      navigate('bills');
    },
    [navigate],
  );

  const openFlow = useCallback((req: FlowRequest) => {
    ensureBackgroundMeta();
    setFlowKey((k) => k + 1);
    setFlow(req);
  }, [ensureBackgroundMeta]);

  const offline = syncedAt !== null && !meta.connected;
  const connectionOffline = offline || unreachable;
  const refreshing = syncing || (syncedAt === null && !unreachable);
  useEffect(() => {
    if (refreshing) setSpinning(true);
  }, [refreshing]);
  const lastOffline = useRef<boolean | null>(null);
  const [connectionAnnouncement, setConnectionAnnouncement] = useState('');
  useEffect(() => {
    if (syncedAt === null && !unreachable) return;
    if (lastOffline.current !== connectionOffline && (lastOffline.current !== null || connectionOffline)) {
      setConnectionAnnouncement(connectionOffline ? 'Offline. Showing saved data.' : 'Back online');
    }
    lastOffline.current = connectionOffline;
  }, [connectionOffline, syncedAt, unreachable]);

  if (!auth) {
    return (
      <div className="flex min-h-dvh items-center justify-center" style={{ backgroundColor: 'var(--bg-canvas)' }}>
        <Spinner variant="ring" />
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-dvh items-center justify-center" style={{ backgroundColor: 'var(--bg-canvas)' }}>
            <Spinner variant="ring" />
          </div>
        }
      >
        <AuthPage
          needsSetup={auth.needsSetup}
          hasPasskeys={auth.hasPasskeys}
          onAuthenticated={() => {
            if (tabRef.current === 'home') setBootstrapHome({ status: 'pending' });
            void loadBootstrap(tabRef.current === 'home');
          }}
        />
      </Suspense>
    );
  }

  // Home's title is the budget it shows (the date is already on the phone); other tabs use their name.
  const shownAccount = account ? meta.accounts.find((a) => a.id === account.id) : undefined;
  const heading = tab === 'home' ? meta.activeBudgetName || 'Kopi' : tab === 'account' ? shownAccount?.name || TITLES.account : TITLES[tab];
  // The Account page isn't in the nav; keep the tab it was opened from highlighted.
  const navTab = tab === 'account' && account ? account.from : tab;
  const navIndex = MOBILE_NAV.findIndex((item) => item?.id === navTab);
  if (navIndex >= 0) lastNavIndex.current = navIndex;
  const shownNavIndex = navIndex >= 0 ? navIndex : lastNavIndex.current;
  // Amber when what's on screen may be out of date: Actual is down, or Kopi itself couldn't be reached.
  const warn = !refreshing && connectionOffline;

  return (
    <div className="min-h-dvh md:flex" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[300] focus:rounded-xl focus:bg-[var(--bg-surface)] focus:p-3 focus:text-[var(--text-primary)]">
        Skip to main content
      </a>
      <div role="status" aria-live="polite" className="sr-only">{connectionAnnouncement}</div>
      {/* Desktop sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-64 md:shrink-0 md:flex-col md:gap-6 md:px-4 md:py-6">
        <div className="flex items-center gap-2.5 px-2">
          <img src="/icon.svg" alt="" className="h-9 w-9 rounded-xl" />
          <div>
            <div className="text-heading">kopi</div>
          </div>
        </div>
        <Button type="button" onClick={() => openFlow({ mode: 'add' })} onPointerEnter={() => void loadTransactionFlow()} variant="default" className="flex h-12 items-center justify-center gap-2 rounded-2xl text-body">
          <Plus className="h-5 w-5" />
          Add transaction
        </Button>
        <nav aria-label="Primary" className="flex flex-1 flex-col gap-1">
          {(experimental.milesTracker
            ? [HOME, ACTIVITY, BUDGET, ACCOUNTS, INVEST, BILLS, MILES, SETTINGS]
            : BASE_SIDEBAR_NAV
          ).map((item) => {
            const Icon = item.icon;
            const active = navTab === item.id;
            return (
              <Button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-2xl px-3.5 py-3 text-body font-bold transition ${active ? '' : '[@media(hover:hover)]:hover:bg-[var(--bg-hover)]'} ${item.id === 'settings' ? 'mt-auto' : ''}`}
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--accent-text)' : 'var(--text-muted)',
                }}
              >
                <Icon className="h-5 w-5" />
                <span className="flex-1 text-left">{item.label}</span>
                {item.id === 'activity' && pendingCount > 0 && (
                  <Badge variant="destructive" className="px-2 py-0.5 text-caption font-bold tabular-nums">
                    {pendingCount}
                  </Badge>
                )}
              </Button>
            );
          })}
        </nav>
      </aside>

      <PullToRefresh onRefresh={refreshAll} disabled={Boolean(flow)}>
        {/* Header and main share the page's width so the title lines up with the content. */}
        <header className={`mx-auto flex w-full ${PAGE_WIDTH[tab]} items-center justify-between gap-2 px-5 pb-2 safe-pt sm:gap-3 md:px-10 md:pt-8`}>
          <div className="min-w-0">
            {tab === 'account' && account && (
              // Negative margins keep the back link's 44px target without crowding the title.
              <Button
                type="button"
                onClick={() => window.history.state?.kopiNavigation ? window.history.back() : navigate(account.from)}
                className="press -my-3.5 -ml-1 flex min-h-11 items-center gap-0.5 pr-2 text-caption font-semibold"
                style={{ color: 'var(--accent-text)' }}
              >
                <ChevronLeft className="h-4 w-4" />
                {account.from === 'home' && meta.activeBudgetName ? meta.activeBudgetName : TITLES[account.from]}
              </Button>
            )}
            {/* Keyed so a new page's title settles in with its content (the same rise as .tab-panel). */}
            {/* Manrope's descenders extend past the tight line box. Padding protects them from
                truncate's overflow clipping; negative margins keep the header spacing intact. */}
            <h1 key={`${tab}:${heading}`} className="view-in -my-1 truncate py-1 text-title">{heading}</h1>
            {warn && <p aria-hidden="true" className="mt-1 flex items-center gap-1.5 text-caption" style={{ color: 'var(--warning)' }}><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: 'var(--warning)' }} />Offline</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              type="button"
              onClick={() => void syncFromHeader()}
              aria-label={refreshing ? 'Refreshing data' : warn ? 'Offline. Retry refresh' : 'Refresh data'}
              aria-busy={refreshing || undefined}
              disabled={refreshing}
              className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: 'var(--bg-surface)' }}
            >
              <RefreshCw
                className={`h-[18px] w-[18px] ${spinning ? 'sync-spin' : ''}`}
                onAnimationIteration={() => {
                  if (!refreshing) setSpinning(false);
                }}
              />
            </Button>
            {tab === 'accounts' && (
              <Toggle
                pressed={accountsEditing}
                onPressedChange={setAccountsEditing}
                aria-label={accountsEditing ? 'Done editing accounts' : 'Edit accounts'}
                title={accountsEditing ? 'Done' : 'Edit accounts'}
                className="press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-200 motion-reduce:transition-none"
                style={{
                  backgroundColor: accountsEditing ? 'var(--accent)' : 'var(--bg-surface)',
                  color: accountsEditing ? 'var(--accent-fg)' : 'var(--text-primary)',
                }}
              >
                {/* Pen and check crossfade as edit mode toggles. */}
                <Pen
                  aria-hidden="true"
                  className={`absolute h-[18px] w-[18px] transition-[opacity,scale] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none ${accountsEditing ? 'scale-50 opacity-0' : ''}`}
                />
                <Check
                  aria-hidden="true"
                  className={`absolute h-[18px] w-[18px] transition-[opacity,scale] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none ${accountsEditing ? '' : 'scale-50 opacity-0'}`}
                />
              </Toggle>
            )}
            <ValueVisibilityButton />
            <Toggle
              onPressedChange={toggleSettings}
              aria-label={tab === 'settings' ? 'Close settings' : 'Settings'}
              pressed={tab === 'settings'}
              className="press flex h-11 w-11 items-center justify-center rounded-full md:hidden"
              style={{ backgroundColor: tab === 'settings' ? 'var(--accent)' : 'var(--bg-surface)', color: tab === 'settings' ? 'var(--accent-fg)' : 'var(--text-primary)' }}
            >
              <UserRound className="h-[18px] w-[18px]" />
            </Toggle>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className={`mx-auto w-full ${PAGE_WIDTH[tab]} flex-1 px-5 pb-36 pt-3 md:px-10 md:pb-12`}>
          <TabPanel id="home" active={tab} visited={visited}>
            <HomePage
              onNavigate={navigate}
              onOpenAccount={openAccount}
              onOpenBill={openBill}
              accounts={meta.accounts}
              categories={meta.categories}
              payees={meta.payees}
              onChanged={handleChanged}
              refreshTrigger={refreshTrigger}
              dataVersion={dataVersion}
              pendingCount={pendingCount}
              hiddenAccountIds={hiddenHomeAccounts}
              milesEnabled={experimental.milesTracker}
              bootstrapHome={bootstrapHome}
              onInitialRecentSettled={ensureBackgroundMeta}
            />
          </TabPanel>
          <TabPanel id="activity" active={tab} visited={visited}>
            <ActivityPage
              accounts={meta.accounts}
              categories={meta.categories}
              categoryGroups={meta.categoryGroups}
              payees={meta.payees}
              baseCurrency={baseCurrency}
              dataVersion={dataVersion}
              active={tab === 'activity'}
              onOpenFlow={openFlow}
              onChanged={handleChanged}
              onToast={showToast}
            />
          </TabPanel>
          <TabPanel id="budget" active={tab} visited={visited}>
            <BudgetPage key={meta.activeBudgetSyncId || 'pending'} budgetId={meta.activeBudgetSyncId || ''} baseCurrency={baseCurrency} accounts={meta.accounts} categories={meta.categories} payees={meta.payees} active={tab === 'budget'} onChanged={handleChanged} refreshTrigger={refreshTrigger} dataVersion={dataVersion} onToast={showToast} />
          </TabPanel>
          <TabPanel id="accounts" active={tab} visited={visited}>
            <AccountsPage
              categories={meta.categories}
              baseCurrency={baseCurrency}
              dataVersion={dataVersion}
              active={tab === 'accounts'}
              hiddenHomeAccounts={hiddenHomeAccounts}
              onToggleHome={setAccountOnHome}
              onOpenAccount={openAccount}
              editing={accountsEditing}
              onToggleEditing={() => setAccountsEditing((v) => !v)}
              onChanged={handleChanged}
              onToast={showToast}
            />
          </TabPanel>
          <TabPanel id="invest" active={tab} visited={visited}>
            <PortfolioPage accounts={meta.accounts} onToast={showToast} refreshTrigger={refreshTrigger} />
          </TabPanel>
          <TabPanel id="bills" active={tab} visited={visited}>
            <SchedulesPage accounts={meta.accounts} payees={meta.payees} baseCurrency={baseCurrency} active={tab === 'bills'} onToast={showToast} refreshTrigger={refreshTrigger} dataVersion={dataVersion} openRequest={billRequest} />
          </TabPanel>
          <TabPanel id="miles" active={tab} visited={visited}>
            {experimental.milesTracker ? (
              <MilesPage
                baseCurrency={baseCurrency}
                refreshTrigger={refreshTrigger}
                dataVersion={dataVersion}
                onChanged={handleChanged}
                onToast={showToast}
              />
            ) : (
              <div className="flex flex-col items-start gap-4 rounded-3xl p-6" style={{ backgroundColor: 'var(--bg-surface)' }}>
                <div>
                  <h2 className="text-heading">Miles tracker is turned off</h2>
                  <p className="mt-1 text-body" style={{ color: 'var(--text-muted)' }}>
                    Turn on Miles tracker under Settings → Experimental to view and update your miles pools.
                  </p>
                </div>
                <Button type="button" variant="default" onClick={() => navigate('settings')} className="h-11 rounded-2xl px-4 text-label">
                  Open Settings
                </Button>
              </div>
            )}
          </TabPanel>
          <TabPanel id="settings" active={tab} visited={visited}>
            <SettingsPage
              budgets={meta.budgets}
              accounts={meta.accounts}
              webAuthnSupportedOrigin={auth.webAuthnSupportedOrigin}
              appearance={appearance}
              experimental={experimental}
              onAppearanceChange={changeAppearance}
              onExperimentalChange={changeExperimental}
              onOpenAccounts={() => navigate('accounts')}
              onOpenMiles={() => navigate('miles')}
              onSettingsUpdated={() => void loadMeta()}
              onLoggedOut={() => {
                rememberSignedIn(false);
                setAuth((prev) => (prev ? { ...prev, authenticated: false, user: null } : null));
              }}
              onToast={showToast}
            />
          </TabPanel>
          <TabPanel id="account" active={tab} visited={visited}>
            {shownAccount ? (
              <AccountPage
                key={shownAccount.id}
                account={shownAccount}
                accounts={meta.accounts}
                categories={meta.categories}
                payees={meta.payees}
                baseCurrency={baseCurrency}
                dataVersion={dataVersion}
                onChanged={handleChanged}
              />
            ) : syncedAt === null ? (
              <div className="flex flex-col gap-4" aria-busy="true">
                <Skeleton className="h-44 rounded-3xl" />
                <Skeleton className="h-56 rounded-3xl" />
              </div>
            ) : (
              <p className="py-6 text-center text-body" style={{ color: 'var(--text-muted)' }}>
                This account is closed or no longer in Actual.
              </p>
            )}
          </TabPanel>
        </main>
      </PullToRefresh>

      {/* Fades content out behind and below the floating nav, so rows don't peek out under it. */}
      <div
        aria-hidden="true"
        className="mobile-nav-chrome pointer-events-none fixed inset-x-0 bottom-0 z-[29] md:hidden"
        style={{
          height: 'calc(max(16px, calc(env(safe-area-inset-bottom) + 8px)) + 100px)',
          background:
            'linear-gradient(to bottom, transparent, color-mix(in srgb, var(--bg-canvas) 85%, transparent) 45%, var(--bg-canvas) 70%)',
        }}
      />

      {/* Mobile floating pill nav */}
      <nav
        aria-label="Primary"
        className="mobile-nav-chrome fixed inset-x-4 z-30 mx-auto grid h-[68px] max-w-md grid-cols-5 items-center rounded-full border px-1.5 md:hidden"
        style={{
          bottom: 'max(16px, calc(env(safe-area-inset-bottom) + 8px))',
          backgroundColor: 'var(--bg-glass)',
          borderColor: 'var(--border-subtle)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
        }}
      >
        {/* The current tab's pill. It slides to the tab you pick, and fades out on pages that aren't in this bar
            (Settings, Accounts, Bills), staying where it was so it slides from there when you come back. */}
        <span
          aria-hidden="true"
          className="nav-indicator"
          data-hidden={navIndex < 0 || undefined}
          style={{ transform: `translateX(${shownNavIndex * 100}%)` }}
        >
          <span style={{ backgroundColor: 'var(--accent-soft)' }} />
        </span>
        {MOBILE_NAV.map((item) => {
          if (!item) {
            return (
              <Button
                key="add"
                type="button"
                onClick={() => openFlow({ mode: 'add' })}
                onPointerDown={() => void loadTransactionFlow()}
                aria-label="Add transaction"
                className="press relative mx-auto flex h-[54px] w-[54px] items-center justify-center rounded-full"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="h-6 w-6" strokeWidth={2.6} />
              </Button>
            );
          }
          const Icon = item.icon;
          const active = navTab === item.id;
          return (
            <Button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              aria-label={item.id === 'activity' && pendingCount > 0 ? `${item.label}, ${pendingCount} pending ${pendingCount === 1 ? 'item' : 'items'} to review` : item.label}
              aria-current={active ? 'page' : undefined}
              className="relative mx-auto flex h-12 w-12 items-center justify-center rounded-full transition-colors duration-200"
              style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}
            >
              <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 2} />
              {item.id === 'activity' && pendingCount > 0 && (
                <Badge
                  variant="destructive"
                  className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center px-1 text-caption font-bold tabular-nums"
                >
                  {pendingCount}
                </Badge>
              )}
            </Button>
          );
        })}
      </nav>

      {flow && (
        <Suspense fallback={null}>
          <TransactionFlow
            key={flowKey}
            request={flow}
            accounts={meta.accounts}
            categories={meta.categories}
            categoryGroups={meta.categoryGroups}
            payees={meta.payees}
            baseCurrency={baseCurrency}
            onClose={() => setFlow(null)}
            onChanged={handleChanged}
          />
        </Suspense>
      )}

      {toasterMounted ? (
        <Suspense fallback={null}>
          <Toaster
            notification={toast}
            onDismiss={() => {
              // The action was pressed, so it doesn't lapse.
              toastRef.current = null;
              setToast(null);
            }}
          />
        </Suspense>
      ) : (
        <div role="status" aria-live="polite" className="sr-only" />
      )}
    </div>
  );
}

/** Renders a tab once it has been visited, then keeps it mounted and hides it while inactive.
 *  The enter animation replays each time it is shown (display:none to block restarts CSS animations). */
function TabPanel({ id, active, visited, children }: { id: AppTab; active: AppTab; visited: ReadonlySet<AppTab>; children: React.ReactNode }) {
  if (!visited.has(id) && id !== active) return null;
  return (
    <div className="tab-panel" hidden={id !== active}>
      <Suspense
        fallback={
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-32 rounded-3xl" />
            <Skeleton className="h-56 rounded-3xl" />
          </div>
        }
      >
        {children}
      </Suspense>
    </div>
  );
}
