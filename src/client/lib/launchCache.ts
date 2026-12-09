/**
 * Last-seen data, so Kopi opens straight onto it instead of a spinner and loading placeholders. iOS closes installed
 * web apps soon after they leave the screen, so every open is a cold start; this makes a cold start look like a warm
 * one while the normal fetches refresh everything behind it.
 *
 * apiFetch saves each successful GET of the paths below (only while signed in); pages read them back with
 * `peekLaunchCache` for their first render. Everything is wiped on sign-out or when the server says the session ended.
 * The hide-values setting still masks whatever is shown from here.
 */

import { categoryTransactionCache } from './categoryTransactionCache';

const PREFIX = 'kopi_launch_v1:';
const SIGNED_IN = 'kopi_signed_in';

/** GETs worth showing on the next open: the shell's metadata and each tab's first screen. */
const KEPT: RegExp[] = [
  /^\/api\/actual\/meta$/,
  /^\/api\/settings$/,
  /^\/api\/inbox(\?status=pending_review)?$/,
  /^\/api\/overview$/,
  /^\/api\/transactions\/recent\?days=60$/,
  /^\/api\/budget\?month=\d{4}-\d{2}$/,
  /^\/api\/portfolio$/,
  /^\/api\/miles$/,
  /^\/api\/schedules$/,
  /^\/api\/accounts$/,
];

/** The path without a `refresh` flag, so a forced refresh updates the same entry. */
function keyOf(path: string): string | null {
  const url = new URL(path, 'http://kopi.local');
  url.searchParams.delete('refresh');
  const key = url.pathname + url.search;
  if (!KEPT.some((re) => re.test(key))) return null;
  // Only this month's budget: that's the one the Budget tab and Home open on.
  const month = url.pathname === '/api/budget' ? url.searchParams.get('month') : null;
  if (month && month !== thisMonth()) return null;
  return key;
}

function thisMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function isRememberedSignedIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN) === 'true';
  } catch {
    return false;
  }
}

export function rememberSignedIn(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN, 'true');
    else {
      localStorage.removeItem(SIGNED_IN);
      clearLaunchCache();
    }
  } catch {
    // Storage unavailable (private mode): Kopi just opens the slow way.
  }
}

/** Called by apiFetch with every successful response. */
export function rememberResponse(path: string, method: string | undefined, data: unknown): void {
  if ((method && method.toUpperCase() !== 'GET') || !isRememberedSignedIn()) return;
  const key = keyOf(path);
  if (!key) return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Full or unavailable: the next open loads from the network as before.
  }
}

/** The last saved response for `path` and when it was fetched, or null. */
export function peekLaunchCache<T>(path: string): { data: T; at: number } | null {
  if (!isRememberedSignedIn()) return null;
  const key = keyOf(path);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as { data: T; at: number }) : null;
  } catch {
    return null;
  }
}

export function clearLaunchCache(): void {
  categoryTransactionCache.suspend();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
    }
  } catch {
    // nothing to clear
  }
}

/** Window event fired when an API call finds the session gone. */
export const SESSION_ENDED = 'kopi:session-ended';
