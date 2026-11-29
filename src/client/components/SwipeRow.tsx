import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './ui/button';

type SwipeAction = {
  label: string;
  icon: ReactNode;
  tone: 'accent' | 'muted' | 'negative';
  mode: 'return' | 'remove' | 'reveal';
  /** Reveal mode only: swiping past FULL_SWIPE of the width runs the action instead of stopping at the button. */
  fullSwipe?: boolean;
  onAction: () => boolean | void | Promise<boolean | void>;
  onComplete?: () => void;
};

const REVEAL_WIDTH = 88;
const FULL_SWIPE = 0.55;

/** How far the row has to travel for letting go to run the action. The icon pops and the phone ticks there. */
function runDistance(action: SwipeAction, width: number): number {
  if (action.mode !== 'reveal') return width * 0.4;
  return action.fullSwipe ? width * FULL_SWIPE : REVEAL_WIDTH * 0.6;
}
const SWIPE_START = 'kopi:swipe-start';
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Touch-only shortcuts. The foreground remains ordinary, keyboard-accessible content. */
export function SwipeRow({ children, right, left, disabled = false, className = '', surface = 'var(--bg-canvas)' }: {
  children: ReactNode;
  right?: SwipeAction;
  left?: SwipeAction;
  disabled?: boolean;
  className?: string;
  surface?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const foreground = useRef<HTMLDivElement>(null);
  const latest = useRef({ right, left, disabled });
  latest.current = { right, left, disabled };
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  const [collapsing, setCollapsing] = useState(false);
  const [working, setWorking] = useState(false);
  const openRef = useRef(false);
  const workingRef = useRef(false);
  const suppressClick = useRef(0);
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const close = useRef(() => {});
  close.current = () => {
    openRef.current = false;
    setOpen(false);
    if (!workingRef.current) { setDragging(false); setOffset(0); setArmed(false); }
  };

  const perform = useRef(async (_action: SwipeAction, _direction: number) => {});
  perform.current = async (action, direction) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    setDragging(false);
    setArmed(false);
    openRef.current = false;
    setOpen(false);
    const remove = action.mode !== 'return';
    setOffset(remove && !reduced() ? direction * (root.current?.offsetWidth ?? 400) : 0);
    // Keep the action and release animation concurrent; errors always bring the row back.
    try {
      const [result] = await Promise.all([action.onAction(), pause(reduced() ? 0 : 260)]);
      if (result === false) { setOffset(0); return; }
      if (remove) {
        setCollapsing(true);
        await pause(reduced() ? 0 : 200);
      }
      action.onComplete?.();
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  };

  useEffect(() => {
    const el = foreground.current;
    if (!el) return;
    let startX = 0, startY = 0, origin = 0, dx = 0, lastX = 0, lastAt = 0, velocity = 0;
    let lock: 'waiting' | 'horizontal' | 'vertical' | null = null;
    let hapticFired = false;
    const reset = () => { lock = null; setDragging(false); setArmed(false); };
    const start = (event: TouchEvent) => {
      // A new touch is a fresh tap: only the click that ends a swipe gets swallowed.
      suppressClick.current = 0;
      if (!window.matchMedia('(pointer: coarse)').matches || latest.current.disabled || workingRef.current || event.touches.length !== 1) return;
      startX = lastX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      lastAt = performance.now();
      velocity = dx = 0;
      origin = openRef.current ? -REVEAL_WIDTH : 0;
      hapticFired = false;
      lock = 'waiting';
      window.dispatchEvent(new CustomEvent(SWIPE_START, { detail: root.current }));
    };
    const move = (event: TouchEvent) => {
      if (!lock || lock === 'vertical') return;
      if (event.touches.length !== 1) { reset(); close.current(); return; }
      const touch = event.touches[0];
      dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (lock === 'waiting') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        if (Math.abs(dy) >= Math.abs(dx)) { lock = 'vertical'; close.current(); return; }
        lock = 'horizontal';
        setDragging(true);
        suppressClick.current = Date.now() + 800;
      }
      if (event.cancelable) event.preventDefault();
      const now = performance.now();
      velocity = (touch.clientX - lastX) / Math.max(1, now - lastAt);
      lastX = touch.clientX;
      lastAt = now;
      let x = origin + dx;
      const action = x > 0 ? latest.current.right : latest.current.left;
      const width = el.offsetWidth;
      if (!action) x = 0;
      else {
        const limit = action.mode === 'reveal' && !action.fullSwipe ? REVEAL_WIDTH : width;
        if (Math.abs(x) > limit) x = Math.sign(x) * (limit + 28 * (1 - Math.exp(-(Math.abs(x) - limit) / 90)));
      }
      const crossed = Boolean(action && Math.abs(x) >= runDistance(action, width));
      if (crossed && !hapticFired) {
        hapticFired = true;
        try { navigator.vibrate?.(8); } catch { /* Unsupported on some browsers. */ }
      }
      setArmed(crossed);
      setOffset(x);
    };
    const end = () => {
      if (lock !== 'horizontal') { reset(); return; }
      suppressClick.current = Date.now() + 800;
      const x = origin + dx;
      const action = x > 0 ? latest.current.right : latest.current.left;
      const width = el.offsetWidth;
      const distance = Math.abs(x);
      const flick = performance.now() - lastAt < 100 && velocity * Math.sign(x) > .5;
      reset();
      if (!action) close.current();
      else if (action.mode === 'reveal') {
        // A long swipe runs the action; a shorter one (or a flick, which is too easy to do by accident) only opens.
        if (action.fullSwipe && distance >= runDistance(action, width)) void perform.current(action, Math.sign(x));
        else if (distance >= REVEAL_WIDTH * .6 || (flick && distance >= width * .25)) {
          openRef.current = true;
          setOpen(true);
          setOffset(-REVEAL_WIDTH);
        } else close.current();
      } else if (distance >= runDistance(action, width) || (flick && distance >= width * .25)) void perform.current(action, Math.sign(x));
      else close.current();
    };
    const cancel = () => { reset(); close.current(); };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', cancel);
    const other = (event: Event) => { if ((event as CustomEvent).detail !== root.current) close.current(); };
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) close.current(); };
    const scroll = () => { if (openRef.current) close.current(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current(); };
    window.addEventListener(SWIPE_START, other);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('keydown', escape);
    return () => {
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', cancel);
      window.removeEventListener(SWIPE_START, other); document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scroll, true); document.removeEventListener('keydown', escape);
    };
  }, []);

  // The side the row last moved to. It stays put while the row springs back to 0, so the colour strip shrinks
  // on the side it came from instead of jumping across.
  const side = useRef<1 | -1>(1);
  if (offset !== 0) side.current = offset > 0 ? 1 : -1;
  const action = side.current > 0 ? right : left;
  const color = action?.tone === 'negative' ? 'var(--negative)' : action?.tone === 'muted' ? 'var(--bg-subtle)' : 'var(--accent)';
  const textColor = action?.tone === 'muted' ? 'var(--text-muted)' : action?.tone === 'negative' ? 'var(--bg-canvas)' : 'var(--accent-fg)';
  return (
    <div ref={root} className={`swipe-row ${className}`} data-collapsing={collapsing || undefined} data-swiping={dragging || undefined}>
      <div className="swipe-row-clip">
        {/* Only as wide as the gap the row leaves, so no colour shows around the row's edges. */}
        <div aria-hidden="true" className="swipe-background"
          style={{ background: color, color: textColor, width: Math.abs(offset), [side.current > 0 ? 'left' : 'right']: 0, justifyContent: side.current > 0 ? 'flex-start' : 'flex-end' }}>
          <span className="swipe-action-content"><span className="swipe-action-icon" data-armed={armed || undefined}>{action?.icon}</span>{action?.label}</span>
        </div>
        {left?.mode === 'reveal' && (
          <div inert={!open || working} aria-hidden={!open || undefined} className="swipe-delete" style={{ width: REVEAL_WIDTH, visibility: open ? 'visible' : 'hidden' }}>
            {/* Same look as the label shown while dragging, so nothing changes when it snaps open. */}
            <Button type="button" className="swipe-action-content h-full" style={{ background: 'var(--negative)', color: 'var(--bg-canvas)' }}
              onClick={() => void perform.current(left, -1)} aria-label="Delete transaction">
              <span className="swipe-action-icon">{left.icon}</span>{left.label}
            </Button>
          </div>
        )}
        <div ref={foreground} className="swipe-foreground" style={{ background: surface, transform: `translate3d(${offset}px, 0, 0)` }}
          inert={working || collapsing} onClickCapture={(event) => {
            if (openRef.current || Date.now() < suppressClick.current) {
              event.preventDefault(); event.stopPropagation(); close.current();
            }
          }}>
          {children}
        </div>
      </div>
    </div>
  );
}
