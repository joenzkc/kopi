import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Drawer } from '@base-ui/react/drawer';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import type { SnapshotPoint } from '@shared/types';
import { Button } from '@client/components/ui/button';
import { Alert } from '@client/components/ui/alert';
import { useFinancialValues } from '../lib/valueVisibility';
import { useOverlayHistory } from '../lib/overlayHistory';

export interface SheetFooterActions {
  /** Requests closing the sheet while respecting `dirty` and `dismissible` guards. */
  requestClose: () => void;
}

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  financialForm?: boolean;
  /** Guard user dismissal while edits are unsaved. Set open=false after saving to close directly. */
  dirty?: boolean;
  dismissible?: boolean;
  /** Render in place as a side panel (wide screens' list + detail) instead of a modal sheet. */
  inline?: boolean;
  /** A stable top edge and keyboard-aware height for search-heavy forms. */
  layout?: 'content' | 'tall';
  /** Modal width on md+ viewports; mobile (< 768px) always uses the full-width bottom sheet. */
  size?: 'default' | 'wide';
  /** Stays above the scrolling body. */
  headerContent?: ReactNode;
  /** Stays below the scrolling body, above the software keyboard. Accepts a render fn for guarded Cancel buttons. */
  footer?: ReactNode | ((actions: SheetFooterActions) => ReactNode);
  children: ReactNode;
}

/** Floating confirmation dialog matching Sheet's discard prompt; reusable across modal and inline workflows. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  cancelLabel = 'Keep editing',
  confirmLabel = 'Discard',
  confirmTone = 'destructive',
  busy = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  cancelLabel?: string;
  confirmLabel?: string;
  confirmTone?: 'default' | 'destructive';
  busy?: boolean;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop forceRender className="sheet-discard-backdrop" />
        <AlertDialog.Viewport className="sheet-discard-viewport">
          <AlertDialog.Popup initialFocus={cancelRef} className="sheet-discard-popup">
            <AlertDialog.Title className="text-heading">{title}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-body" style={{ color: 'var(--text-secondary)' }}>
              {description}
            </AlertDialog.Description>
            <div className="mt-5 flex gap-3">
              <AlertDialog.Close
                render={
                  <Button
                    ref={cancelRef}
                    type="button"
                    variant={confirmTone === 'destructive' ? 'default' : 'secondary'}
                    disabled={busy}
                    className="min-h-11 flex-1 rounded-xl px-3 text-label"
                  />
                }
              >
                {cancelLabel}
              </AlertDialog.Close>
              <Button
                type="button"
                variant={confirmTone === 'destructive' ? 'secondary' : 'default'}
                disabled={busy}
                className="min-h-11 flex-1 rounded-xl px-3 text-label"
                style={confirmTone === 'destructive' ? { color: 'var(--negative)' } : undefined}
                onClick={onConfirm}
              >
                {confirmLabel}
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** Shared inline confirmation; keep the form mounted so keeping edits preserves its state. */
export function DiscardChangesPrompt({ onDiscard, onKeepEditing }: { onDiscard: () => void; onKeepEditing: () => void }) {
  const titleId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    keepRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <Alert role="alertdialog" aria-labelledby={titleId} className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--negative-soft)' }}>
      <h3 id={titleId} className="text-heading">Discard changes?</h3>
      <div className="flex gap-2">
        <Button ref={keepRef} type="button" variant="secondary" className="min-h-11 flex-1 rounded-xl px-3 text-label" onClick={onKeepEditing}>
          Keep editing
        </Button>
        <Button type="button" className="min-h-11 flex-1 rounded-xl px-3 text-label" style={{ backgroundColor: 'var(--negative)', color: 'var(--bg-canvas)' }} onClick={onDiscard}>
          Discard
        </Button>
      </div>
    </Alert>
  );
}

function HiddenForm({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  if (revealed) return children;
  return (
    <Button type="button" variant="secondary" className="min-h-11 rounded-xl px-4 text-label" onClick={() => setRevealed(true)}>
      Show values in this form
    </Button>
  );
}

/**
 * Bottom sheet on phones (swipe down or tap outside to dismiss), centred panel on desktop.
 * Base UI Drawer: modal focus trap, scroll lock, nested-sheet aware; motion lives in index.css (.sheet-*).
 */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  financialForm,
  dirty = false,
  dismissible = true,
  inline,
  layout = 'content',
  size = 'default',
  headerContent,
  footer,
  children,
}: SheetProps) {
  const { valuesHidden } = useFinancialValues();
  const popupRef = useRef<HTMLDivElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const KeyboardProvider = layout === 'tall' ? Drawer.VirtualKeyboardProvider : Fragment;
  const floatingDiscard = layout === 'tall' && !inline;
  const replaceForm = confirmDiscard && !floatingDiscard;

  // Pages often mount a sheet already open (`{x && <Sheet open …/>}`) and unmount it on close.
  // The drawer only animates a closed→open change, so open one frame after mount, and on dismiss
  // play the exit first and only then tell the page (which may unmount us).
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const dismissing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open) {
      setShown(false);
      setConfirmDiscard(false);
      return;
    }
    setClosing(false);
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, [open]);

  function dismiss() {
    setConfirmDiscard(false);
    if (inline) onClose();
    else {
      dismissing.current = true;
      setClosing(true);
      setShown(false);
      if (!shown) finishDismiss();
    }
  }

  function requestClose() {
    if (!dismissible) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    dismiss();
  }

  function finishDismiss() {
    if (!dismissing.current) return;
    dismissing.current = false;
    onClose();
    // The page can refuse to close (e.g. while saving): if it still wants us open, come back.
    setTimeout(() => {
      if (mounted.current && openRef.current) {
        setClosing(false);
        setShown(true);
      }
    }, 0);
  }

  useOverlayHistory(open && !inline && !closing, () => {
    if (!dismissible) return false;
    if (dirty) {
      setConfirmDiscard(true);
      return false;
    }
    dismiss();
    return true;
  });

  useOverlayHistory(open && floatingDiscard && confirmDiscard && !closing, () => {
    setConfirmDiscard(false);
    return true;
  });

  const resolvedFooter = typeof footer === 'function' ? footer({ requestClose }) : footer;

  const body = (
    <>
      {replaceForm && <DiscardChangesPrompt onDiscard={dismiss} onKeepEditing={() => setConfirmDiscard(false)} />}
      <div hidden={replaceForm}>{financialForm && valuesHidden ? <HiddenForm>{children}</HiddenForm> : children}</div>
    </>
  );

  if (inline) {
    if (!open) return null;
    // Same header and body as the sheet, laid out in the page; the body scrolls within the viewport.
    return (
      <section
        aria-label={title}
        className="view-in flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden rounded-3xl border"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4" style={{ borderBottom: headerContent ? undefined : '1px solid var(--border-subtle)' }}>
          <div className="min-w-0 pt-1.5">
            <h2 className="text-heading">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 break-words text-caption" style={{ color: 'var(--text-muted)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <Button
            type="button"
            disabled={!dismissible}
            onClick={requestClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        {headerContent && <div hidden={replaceForm} className="sheet-header-content">{headerContent}</div>}
        <div className="sheet-body">{body}</div>
        {resolvedFooter && <div hidden={replaceForm} className="sheet-footer">{resolvedFooter}</div>}
      </section>
    );
  }

  return (
    <Drawer.Root
      open={shown}
      onOpenChange={(next, details) => {
        if (next) return;
        if (!dismissible) { details.cancel(); return; }
        if (dirty) {
          details.cancel();
          setConfirmDiscard(true);
          return;
        }
        dismiss();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) finishDismiss();
      }}
      swipeDirection="down"
    >
      <KeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="sheet-backdrop" />
          <Drawer.Viewport className="sheet-viewport" data-layout={layout}>
            <Drawer.Popup
              ref={popupRef}
              // Touch/mouse: focus the panel itself so opening a form doesn't summon the keyboard.
              initialFocus={(type) => (type === 'keyboard' ? true : popupRef.current)}
              className="sheet-popup"
              data-layout={layout}
              data-size={size === 'wide' ? 'wide' : undefined}
            >
              <div aria-hidden="true" className="sheet-handle" />
              <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-2 md:pt-4" style={{ borderBottom: headerContent ? undefined : '1px solid var(--border-subtle)' }}>
                <div className="min-w-0 pt-1.5">
                  <Drawer.Title className="text-heading" style={{ color: 'var(--text-primary)' }}>
                    {title}
                  </Drawer.Title>
                  {subtitle && (
                    <Drawer.Description className="mt-0.5 break-words text-caption" style={{ color: 'var(--text-muted)' }}>
                      {subtitle}
                    </Drawer.Description>
                  )}
                </div>
                <Drawer.Close
                  disabled={!dismissible}
                  render={
                    <Button
                      type="button"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                      aria-label="Close"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  }
                />
              </div>
              {headerContent && <div hidden={replaceForm} className="sheet-header-content">{headerContent}</div>}
              <Drawer.Content className="sheet-body">
                {body}
              </Drawer.Content>
              {resolvedFooter && <div hidden={replaceForm} className="sheet-footer">{resolvedFooter}</div>}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </KeyboardProvider>
      {floatingDiscard && (
        <ConfirmDialog
          open={confirmDiscard}
          onOpenChange={setConfirmDiscard}
          title="Discard changes?"
          description="Your changes haven’t been saved."
          cancelLabel="Keep editing"
          confirmLabel="Discard"
          onConfirm={dismiss}
        />
      )}
    </Drawer.Root>
  );
}

export function NetWorthSparkline({ snapshots }: { snapshots: SnapshotPoint[] }) {
  if (snapshots.length < 2) return null;
  const values = snapshots.map((s) => s.netWorth);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 260;
  const height = 40;

  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - 4 - ((v - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const isUp = values[values.length - 1] >= values[0];
  const stroke = isUp ? 'var(--accent)' : 'var(--negative)';

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-10 w-full overflow-visible">
      <defs>
        <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.16" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon fill="url(#sparkFill)" points={`0,${height} ${points} ${width},${height}`} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}
