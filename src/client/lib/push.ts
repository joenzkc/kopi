import type { NotificationsStatusResponse, PushSubscriptionRecord } from '@shared/types';
import { apiFetch } from './api';

/** Set while push is meant to be on for this device, so Kopi can put it back if it goes missing. */
const WANTED = 'kopi_push_wanted';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function setPushWanted(wanted: boolean): void {
  try {
    if (wanted) localStorage.setItem(WANTED, 'true');
    else localStorage.removeItem(WANTED);
  } catch {
    // Storage unavailable: no automatic repair on this device.
  }
}

function pushWanted(): boolean {
  try {
    return localStorage.getItem(WANTED) === 'true';
  } catch {
    return false;
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;

  return new Promise<ServiceWorkerRegistration | null>((resolve) => {
    const timer = setTimeout(() => resolve(existing ?? null), 6000);
    navigator.serviceWorker.ready
      .then((reg) => {
        clearTimeout(timer);
        resolve(reg);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(existing ?? null);
      });
  });
}

/** Sends this device's subscription to the server (it upserts by endpoint). */
export async function registerSubscription(sub: PushSubscription): Promise<PushSubscriptionRecord[]> {
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Browser returned an incomplete push subscription');
  }
  const res = await apiFetch<{ subscriptions: PushSubscriptionRecord[] }>('/api/notifications/subscriptions', {
    method: 'POST',
    body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }),
  });
  return res.subscriptions;
}

/** Whether `sub` was made with the server's current key (false if the browser can't say). */
function usesKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return true;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

export type PushRepair =
  | { result: 'ok' | 'off' | 'error' }
  /** The browser lost the subscription and won't make a new one without a tap; call `retry` from a tap handler. */
  | { result: 'needs-tap'; retry: () => Promise<void> };

/**
 * Keeps push working on this device across deploys and browser quirks. iOS in particular can drop a web app's
 * subscription (and has no event to say so), and the server forgets a subscription once Apple reports it gone.
 * Run on every open: if push is meant to be on here, make sure this device has a subscription made with the
 * server's current key and that the server has it.
 */
export async function repairPushSubscription(): Promise<PushRepair> {
  if (!pushSupported() || Notification.permission !== 'granted') return { result: 'off' };
  try {
    const reg = await getServiceWorkerRegistration();
    if (!reg) return { result: 'error' };
    const status = await apiFetch<NotificationsStatusResponse>('/api/notifications/status');
    const onServer = (endpoint: string) => status.subscriptions.some((s) => s.endpoint === endpoint);
    let sub = await reg.pushManager.getSubscription();

    if (!pushWanted()) {
      // Set up before Kopi tracked this: adopt it if the server knows this device.
      if (sub && onServer(sub.endpoint)) setPushWanted(true);
      return { result: 'off' };
    }

    const key = urlBase64ToUint8Array(status.vapidPublicKey);
    if (sub && !usesKey(sub, key)) {
      await sub.unsubscribe().catch(() => undefined);
      sub = null;
    }
    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      } catch {
        return {
          result: 'needs-tap',
          // Subscribe first, while the tap still counts as a user gesture; then tell the server.
          retry: async () => {
            const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
            await registerSubscription(fresh);
          },
        };
      }
    }
    if (!onServer(sub.endpoint)) await registerSubscription(sub);
    return { result: 'ok' };
  } catch {
    return { result: 'error' };
  }
}
