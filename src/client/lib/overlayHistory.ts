import { useLayoutEffect, useRef, useState } from 'react';

type HistoryState = Record<string, unknown> & { kopiOverlay?: string; kopiHistoryIndex?: number };
type Overlay = { id: string; order: number; onBack: () => boolean; url: string; pushed: boolean };
type HistoryWindow = Pick<Window, 'history' | 'location' | 'addEventListener'>;

const stateOf = (value: unknown): HistoryState => value && typeof value === 'object' ? value as HistoryState : {};
const indexOf = (state: HistoryState) => typeof state.kopiHistoryIndex === 'number' ? state.kopiHistoryIndex : 0;

/** One coordinator for sheets and the transaction dialog; exported for a DOM-free logic check. */
export function createOverlayHistory(host: HistoryWindow) {
  const overlays: Overlay[] = [];
  const handled = new WeakMap<PopStateEvent, boolean>();
  let current = stateOf(host.history.state);
  let traversal: { skipPage: boolean; overlayClosed: boolean } | null = null;
  let flushPending = false;

  if (typeof current.kopiHistoryIndex !== 'number') {
    current = { ...current, kopiHistoryIndex: 0 };
    host.history.replaceState(current, '');
  }

  const live = (id: string | undefined) => overlays.find((overlay) => overlay.id === id && overlay.pushed);
  const retired = (state: HistoryState) => Boolean(state.kopiOverlay && !live(state.kopiOverlay));
  const remove = (overlay: Overlay) => {
    const index = overlays.indexOf(overlay);
    if (index !== -1) overlays.splice(index, 1);
    // Leave the history slot in place. Back consumes retired slots lazily, so cleanup never
    // schedules a history.back() that could accidentally undo a subsequent page navigation.
  };

  function register(id: string, order: number, onBack: () => boolean) {
    const overlay: Overlay = { id, order, onBack, url: host.location.href, pushed: false };
    overlays.push(overlay);
    if (!flushPending) {
      flushPending = true;
      queueMicrotask(() => {
        flushPending = false;
        // React mounts child effects first. Render order puts a newly mounted parent beneath
        // its children, and batching also avoids duplicate entries during StrictMode replay.
        for (const pending of overlays.filter((item) => !item.pushed).sort((a, b) => a.order - b.order)) {
          remove(pending);
          overlays.push(pending);
          current = stateOf(host.history.state);
          const reuse = retired(current);
          current = { ...current, kopiOverlay: pending.id, kopiHistoryIndex: indexOf(current) + (reuse ? 0 : 1) };
          if (reuse) host.history.replaceState(current, '', pending.url);
          else host.history.pushState(current, '', pending.url);
          pending.pushed = true;
        }
      });
    }
    return () => remove(overlay);
  }

  function onPopState(event: PopStateEvent): boolean {
    const cached = handled.get(event);
    if (cached !== undefined) return cached;
    const previous = current;
    current = stateOf(event.state);
    // Older/reloaded entries may predate our index. A fresh overlay push has no forward
    // entries, so returning to an unindexed entry must still dismiss its live overlay.
    const backwards = typeof current.kopiHistoryIndex !== 'number' || indexOf(current) < indexOf(previous);
    if (!backwards) {
      traversal = null;
      handled.set(event, false);
      return false;
    }

    const progress = traversal ?? { skipPage: retired(previous), overlayClosed: false };
    traversal = null;
    const top = overlays.filter((overlay) => overlay.pushed).at(-1);
    if (top && previous.kopiOverlay === top.id) {
      if (!top.onBack()) {
        // Dirty (or busy): restore the guard immediately, so repeated Back cannot escape it.
        current = { ...previous, kopiHistoryIndex: indexOf(current) + 1 };
        host.history.pushState(current, '', top.url);
        handled.set(event, true);
        return true;
      }
      remove(top);
      progress.overlayClosed = true;
    }

    if (retired(current) || progress.skipPage) {
      // Leaving a retired current overlay also crosses its duplicate underlying page. When
      // arriving from a different page, only skip the retired overlay slots themselves.
      if (!retired(current)) progress.skipPage = false;
      traversal = progress;
      handled.set(event, true);
      host.history.back();
      return true;
    }
    handled.set(event, progress.overlayClosed);
    return progress.overlayClosed;
  }

  function pushPage(state: unknown, url: URL) {
    const { kopiOverlay: _overlay, ...pageState } = stateOf(state);
    current = { ...pageState, kopiHistoryIndex: indexOf(stateOf(host.history.state)) + 1 };
    traversal = null;
    host.history.pushState(current, '', url);
  }

  // Capture phase runs before App's listener regardless of effect registration order.
  host.addEventListener('popstate', onPopState, true);
  return { register, onPopState, pushPage };
}

let coordinator: ReturnType<typeof createOverlayHistory> | undefined;
const historyCoordinator = () => coordinator ??= createOverlayHistory(window);
let nextOverlay = 0;
const session = Math.random().toString(36).slice(2);

/** Return true from onBack only when dismissal is allowed. */
export function useOverlayHistory(open: boolean, onBack: () => boolean) {
  const [order] = useState(() => ++nextOverlay);
  const callback = useRef(onBack);
  useLayoutEffect(() => { callback.current = onBack; });
  useLayoutEffect(() => {
    if (!open) return;
    return historyCoordinator().register(`${session}-${order}`, order, () => callback.current());
  }, [open, order]);
}

export function pushPageHistory(state: unknown, url: URL) {
  historyCoordinator().pushPage(state, url);
}

export function listenToPageHistory(onPop: () => void) {
  const history = historyCoordinator();
  const listener = (event: PopStateEvent) => { if (!history.onPopState(event)) onPop(); };
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
