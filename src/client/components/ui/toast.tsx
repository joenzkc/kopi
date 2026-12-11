import { useEffect, useState } from 'react';
import { Toast as ToastPrimitive } from 'radix-ui';
import { cn } from '@client/lib/utils';
import { useFinancialValues } from '@client/lib/valueVisibility';
import { Button } from './button';

/** `onLapse` runs if the toast goes away (times out, is replaced, or the app is left) without the button pressed. */
type ToastAction = { label: string; onClick: () => void; onLapse?: () => void };
type ToastMessage = { msg: string; tone: 'success' | 'error'; privateMessage?: string; action?: ToastAction };

/** How long the closing toast stays on screen; matches the toast-out animation in index.css. */
const EXIT_MS = 160;

function Toaster({ notification, onDismiss }: { notification: ToastMessage | null; onDismiss: () => void }) {
  const { valuesHidden } = useFinancialValues();
  const message = valuesHidden ? notification?.privateMessage ?? notification?.msg : notification?.msg;
  // The toast being drawn: the current one, or the one that just closed while it animates out. Each new toast
  // gets a new id, so a replacement rises in afresh instead of swapping its text in place.
  const [shown, setShown] = useState<{ note: ToastMessage; id: number } | null>(null);
  if (notification && shown?.note !== notification) setShown({ note: notification, id: (shown?.id ?? 0) + 1 });
  useEffect(() => {
    if (notification || !shown) return;
    const timer = setTimeout(() => setShown(null), EXIT_MS);
    return () => clearTimeout(timer);
  }, [notification, shown]);
  const shownNote = shown?.note;
  const shownMessage = valuesHidden ? shownNote?.privateMessage ?? shownNote?.msg : shownNote?.msg;
  // The persistent polite region below announces each message as its text changes.
  const [announcerContainer] = useState(() => document.createDocumentFragment());
  const [modalOpen, setModalOpen] = useState(false);
  const hasAction = Boolean(notification?.action);
  useEffect(() => {
    if (!hasAction) {
      setModalOpen(false);
      return;
    }
    // Toast actions must join the tab order, but never take Escape/focus priority from a sheet.
    const update = () => setModalOpen(Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] });
    return () => observer.disconnect();
  }, [hasAction]);

  return (
    <ToastPrimitive.Provider duration={Infinity} announcerContainer={announcerContainer}>
      {/* Keep passive notifications mounted; expose the action only outside modal sheets. */}
      <ToastPrimitive.Root
        key={shown?.id ?? 0}
        data-slot="toast"
        forceMount
        open={notification !== null}
        hidden={!shown}
        tabIndex={-1}
        className={cn(
          'toast pointer-events-auto flex items-center gap-3 rounded-full px-4 py-2.5 text-label font-bold text-background shadow-lg',
          shownNote?.tone === 'error' ? 'bg-destructive' : 'bg-foreground',
        )}
      >
        <span aria-hidden="true">{shownMessage}</span>
        {shownNote?.action && (
          <Button
            type="button"
            className="-my-2 min-h-11 min-w-11 rounded-full px-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bg-canvas)]"
            onClick={() => { const action = notification?.action; if (!action) return; onDismiss(); action.onClick(); }}
          >
            {shownNote.action.label}
          </Button>
        )}
      </ToastPrimitive.Root>
      <div inert={!notification?.action || modalOpen}>
        <ToastPrimitive.Viewport
          data-slot="toast-viewport"
          hotkey={[]}
          label="Notifications"
          // Clear the mobile nav pill: its offset (incl. the home-indicator inset, see App.tsx) + its 68px height + a 12px gap.
          className="pointer-events-none fixed inset-x-0 bottom-[calc(max(16px,_env(safe-area-inset-bottom)_+_8px)_+_80px)] z-[70] flex justify-center px-4 md:bottom-8"
        />
      </div>
      <div role="status" aria-live="polite" className="sr-only">{message}</div>
    </ToastPrimitive.Provider>
  );
}

export { Toaster };
export type { ToastMessage, ToastAction };
