import { useEffect, type RefObject } from 'react';

const KEYBOARD_RESIZE_THRESHOLD = 60;
const KEYBOARD_VISIBILITY_MARGIN = 16;
const INPUT_TAP_MOVE_THRESHOLD = 10;
const KEYBOARD_INPUT_TYPES = new Set(['email', 'number', 'password', 'search', 'tel', 'text', 'url']);

interface KeyboardViewportState {
  top: number;
  bottom: number;
  inset: number;
}

function isKeyboardInputElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly;
  if (element instanceof HTMLInputElement && KEYBOARD_INPUT_TYPES.has(element.type)) {
    return !element.disabled && !element.readOnly;
  }
  return false;
}

function getContentEditableHost(element: HTMLElement): HTMLElement {
  let host = element;
  while (host.parentElement?.isContentEditable) {
    host = host.parentElement;
  }
  return host;
}

function resolveKeyboardInput(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (isKeyboardInputElement(target)) {
    return target.isContentEditable ? getContentEditableHost(target) : target;
  }
  const label = target.closest('label');
  const control = label?.control ?? null;
  return isKeyboardInputElement(control) ? control : null;
}

function findVerticalScrollContainer(start: HTMLElement, boundary: HTMLElement): HTMLElement | null {
  let el = start.parentElement;
  while (el && el !== boundary) {
    const style = window.getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
      return el;
    }
    el = el.parentElement;
  }
  el = start.parentElement;
  while (el && el !== boundary) {
    const style = window.getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY)) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function overrideGeometryDuringFocus(target: HTMLElement, translateY: number): () => void {
  const previousOpacity = target.style.opacity;
  const previousTransform = target.style.transform;
  const previousTransition = target.style.transition;
  target.style.transition = 'none';
  target.style.opacity = '0';
  target.style.transform = `translateY(${translateY}px)`;
  return () => {
    target.style.opacity = previousOpacity;
    target.style.transform = previousTransform;
    target.style.transition = previousTransition;
  };
}

function focusInputWithoutPageScroll(target: HTMLElement) {
  const wasFocused = document.activeElement === target;
  const restore = overrideGeometryDuringFocus(target, -2000);
  try {
    if (wasFocused) target.blur();
    target.focus({ preventScroll: true });
  } finally {
    restore();
  }
}

function createKeyboardViewportReader() {
  let keyboardVisualHeight = -1;
  let smallViewportProbe: HTMLDivElement | null = null;

  function read(): KeyboardViewportState | null {
    const vv = window.visualViewport;
    if (!vv || vv.scale !== 1) return null;

    const layoutHeight = window.innerHeight;
    const visualHeight = vv.height;
    if (layoutHeight - visualHeight > KEYBOARD_RESIZE_THRESHOLD) {
      keyboardVisualHeight = visualHeight;
    } else if (Math.abs(visualHeight - keyboardVisualHeight) > KEYBOARD_RESIZE_THRESHOLD) {
      keyboardVisualHeight = -1;
      return null;
    }

    if (!smallViewportProbe) {
      smallViewportProbe = document.createElement('div');
      smallViewportProbe.style.cssText = 'position:fixed;top:0;height:100svh;visibility:hidden;pointer-events:none';
      document.body.appendChild(smallViewportProbe);
    }

    const layoutFollowsKeyboard = smallViewportProbe.offsetHeight - visualHeight <= KEYBOARD_RESIZE_THRESHOLD;
    const top = Math.max(0, vv.offsetTop);
    const bottom = layoutFollowsKeyboard ? layoutHeight : Math.min(layoutHeight, top + visualHeight);
    return {
      top,
      bottom,
      inset: Math.max(0, Math.ceil(layoutHeight - bottom)),
    };
  }

  function reset() {
    keyboardVisualHeight = -1;
  }

  function destroy() {
    smallViewportProbe?.remove();
    smallViewportProbe = null;
  }

  return { read, reset, destroy };
}

/**
 * Tracks software keyboard presence across the PWA:
 * - Sets `data-keyboard-open` and `--pwa-keyboard-inset` on `<html>` so mobile chrome (floating bottom
 *   nav, popovers) adapts cleanly while typing.
 * - Restores stuck iOS standalone PWA viewport scroll offsets after the keyboard closes.
 */
export function usePwaKeyboard() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const reader = createKeyboardViewportReader();
    const root = document.documentElement;
    let rafId = 0;
    let restoreRafId = 0;
    let wasOpen = false;

    function sync() {
      rafId = 0;
      const active = resolveKeyboardInput(document.activeElement);
      const kb = active ? reader.read() : null;
      const isOpen = kb !== null;

      if (isOpen) {
        root.setAttribute('data-keyboard-open', '');
        root.style.setProperty('--pwa-keyboard-inset', `${kb.inset}px`);
      } else {
        root.removeAttribute('data-keyboard-open');
        root.style.setProperty('--pwa-keyboard-inset', '0px');
        if (wasOpen) {
          reader.reset();
          if (restoreRafId) cancelAnimationFrame(restoreRafId);
          restoreRafId = requestAnimationFrame(() => {
            restoreRafId = 0;
            if (!vv || vv.scale !== 1) return;
            if (resolveKeyboardInput(document.activeElement)) return;
            const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            if (vv.offsetTop > 0 || window.scrollY > maxScrollY) {
              window.scrollTo({
                left: window.scrollX,
                top: Math.min(window.scrollY, maxScrollY),
                behavior: 'instant',
              });
            }
          });
        }
      }
      wasOpen = isOpen;
    }

    function scheduleSync() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(sync);
    }

    vv.addEventListener('resize', scheduleSync);
    vv.addEventListener('scroll', scheduleSync);
    window.addEventListener('resize', scheduleSync);
    document.addEventListener('focusin', scheduleSync, true);
    document.addEventListener('focusout', scheduleSync, true);
    scheduleSync();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (restoreRafId) cancelAnimationFrame(restoreRafId);
      vv.removeEventListener('resize', scheduleSync);
      vv.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      document.removeEventListener('focusin', scheduleSync, true);
      document.removeEventListener('focusout', scheduleSync, true);
      root.removeAttribute('data-keyboard-open');
      root.style.removeProperty('--pwa-keyboard-inset');
      reader.destroy();
    };
  }, []);
}

/**
 * Keyboard-aware focus and inset handling for full-screen modal dialogs (like TransactionFlow) that
 * don't use Base UI's `Drawer.VirtualKeyboardProvider`:
 * - Prevents iOS WebKit focus-reveal viewport panning on tap and previous/next keyboard arrows.
 * - Sets `--keyboard-inset` on the container so headers stay pinned and footers/lists stay above the keyboard.
 * - Smoothly centers the focused input inside its scrollable region above the keyboard.
 */
export function useDialogVirtualKeyboard(containerRef: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    if (!container) return;

    const vv = window.visualViewport;
    const reader = createKeyboardViewportReader();
    const baseScrollX = window.scrollX;
    const baseScrollY = window.scrollY;

    let focusedTarget: HTMLElement | null = null;
    let programmaticFocus = false;
    let restorePreemptedFocus: (() => void) | null = null;
    let touchStart: { x: number; y: number } | null = null;
    let touchMoved = false;
    let alignRafId = 0;
    let realignTimer = 0;

    const setInset = (inset: number) => {
      container.style.setProperty('--keyboard-inset', `${Math.max(0, Math.ceil(inset))}px`);
    };

    const consumePreemptedFocus = () => {
      restorePreemptedFocus?.();
      restorePreemptedFocus = null;
    };

    const restoreWindowScroll = () => {
      if (!focusedTarget) return false;
      if (window.scrollX === baseScrollX && window.scrollY === baseScrollY) return false;
      if (!reader.read()) return false;
      window.scrollTo({ left: baseScrollX, top: baseScrollY, behavior: 'instant' });
      return true;
    };

    const align = () => {
      alignRafId = 0;
      consumePreemptedFocus();
      const target = focusedTarget;
      if (!target || !container.contains(target)) {
        setInset(0);
        return;
      }

      restoreWindowScroll();
      const kb = reader.read();
      if (!kb) {
        setInset(0);
        return;
      }

      setInset(kb.inset);

      const scrollTarget = findVerticalScrollContainer(target, container);
      if (!scrollTarget) return;
      const maxScrollTop = Math.max(0, scrollTarget.scrollHeight - scrollTarget.clientHeight);
      if (maxScrollTop <= 0) return;

      const scrollRect = scrollTarget.getBoundingClientRect();
      const visibleTop = Math.max(scrollRect.top, kb.top) + KEYBOARD_VISIBILITY_MARGIN;
      const visibleBottom = Math.min(scrollRect.bottom, kb.bottom) - KEYBOARD_VISIBILITY_MARGIN;
      if (visibleBottom <= visibleTop) return;

      const targetRect = target.getBoundingClientRect();
      if (targetRect.top >= visibleTop && targetRect.bottom <= visibleBottom) return;

      const nextScrollTop = scrollTarget.scrollTop + (targetRect.top + targetRect.bottom - visibleTop - visibleBottom) / 2;
      const destination = Math.round(Math.max(0, Math.min(maxScrollTop, nextScrollTop)));
      if (Math.abs(scrollTarget.scrollTop - destination) <= 1) return;

      const behavior: ScrollBehavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      scrollTarget.scrollTo({ top: destination, behavior });
    };

    const scheduleAlign = () => {
      if (alignRafId) cancelAnimationFrame(alignRafId);
      alignRafId = requestAnimationFrame(align);
    };

    const scheduleDelayedRealign = () => {
      if (realignTimer) window.clearTimeout(realignTimer);
      realignTimer = window.setTimeout(() => {
        realignTimer = 0;
        align();
      }, 180);
    };

    const captureTarget = (eventTarget: EventTarget | null) => {
      const target = resolveKeyboardInput(eventTarget);
      if (!target || !container.contains(target)) return false;
      focusedTarget = target;
      return true;
    };

    const releaseTarget = () => {
      focusedTarget = null;
      reader.reset();
      if (realignTimer) {
        window.clearTimeout(realignTimer);
        realignTimer = 0;
      }
      scheduleAlign();
    };

    const onFocus = (event: FocusEvent) => {
      if (restorePreemptedFocus && focusedTarget && focusedTarget === event.target) {
        focusedTarget.focus({ preventScroll: true });
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      programmaticFocus = false;
      consumePreemptedFocus();
      if (!captureTarget(event.target)) {
        releaseTarget();
        return;
      }
      if (reader.read()) scheduleDelayedRealign();
      scheduleAlign();
    };

    const onFocusOut = (event: FocusEvent) => {
      if (programmaticFocus) return;
      if (captureTarget(event.relatedTarget)) {
        const kb = reader.read();
        if (focusedTarget && kb) {
          consumePreemptedFocus();
          const rect = focusedTarget.getBoundingClientRect();
          restorePreemptedFocus = overrideGeometryDuringFocus(
            focusedTarget,
            (kb.top + kb.bottom - rect.top - rect.bottom) / 2,
          );
        }
        scheduleAlign();
        return;
      }
      releaseTarget();
    };

    const onViewportUpdate = () => {
      if (focusedTarget || captureTarget(document.activeElement)) {
        scheduleAlign();
      }
    };

    const onWindowScroll = () => {
      if (restoreWindowScroll()) scheduleAlign();
    };

    const onPointerDown = () => {
      if (focusedTarget && alignRafId) {
        cancelAnimationFrame(alignRafId);
        alignRafId = 0;
      }
      if (realignTimer) {
        window.clearTimeout(realignTimer);
        realignTimer = 0;
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      touchMoved = false;
      touchStart = touch ? { x: touch.clientX, y: touch.clientY } : null;
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch || !touchStart || touchMoved) return;
      if (Math.abs(touch.clientX - touchStart.x) > INPUT_TAP_MOVE_THRESHOLD || Math.abs(touch.clientY - touchStart.y) > INPUT_TAP_MOVE_THRESHOLD) {
        touchMoved = true;
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      const moved = touchMoved;
      const hadStart = touchStart !== null;
      touchStart = null;
      touchMoved = false;
      if (!hadStart || moved) return;
      if (vv && vv.scale !== 1) return;

      const touch = event.changedTouches[0] ?? event.touches[0];
      if (!touch) return;

      const exactTarget = document.elementFromPoint(touch.clientX, touch.clientY);
      if (exactTarget instanceof Element && exactTarget.closest('button, a, [role="button"], select') && !isKeyboardInputElement(exactTarget)) {
        return;
      }
      const focusTarget = resolveKeyboardInput(exactTarget) ?? resolveKeyboardInput(event.target);
      const clickTarget = exactTarget instanceof Element && container.contains(exactTarget) ? exactTarget : (event.target instanceof Element ? event.target : null);
      if (!focusTarget || !clickTarget || !container.contains(focusTarget)) return;

      // Let taps on an already-focused input reposition the caret naturally.
      if (document.activeElement === focusTarget && (!vv || reader.read() !== null)) return;

      event.preventDefault();
      programmaticFocus = true;
      try {
        focusInputWithoutPageScroll(focusTarget);
      } finally {
        programmaticFocus = false;
      }

      const ClickCtor = window.PointerEvent ?? window.MouseEvent;
      clickTarget.dispatchEvent(new ClickCtor('click', {
        bubbles: true,
        cancelable: true,
        clientX: touch.clientX,
        clientY: touch.clientY,
        detail: 1,
        view: window,
      }));
      if (clickTarget !== focusTarget && document.activeElement === focusTarget) {
        focusTarget.focus({ preventScroll: true });
      }
    };

    const onTouchCancel = () => {
      touchStart = null;
      touchMoved = false;
    };

    vv?.addEventListener('resize', onViewportUpdate);
    vv?.addEventListener('scroll', onViewportUpdate);
    window.addEventListener('resize', onViewportUpdate);
    window.addEventListener('scroll', onWindowScroll);
    document.addEventListener('focus', onFocus, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('touchend', onTouchEnd, { passive: false });
    container.addEventListener('touchcancel', onTouchCancel, { passive: true });

    if (captureTarget(document.activeElement)) {
      scheduleAlign();
    }

    return () => {
      if (alignRafId) cancelAnimationFrame(alignRafId);
      if (realignTimer) window.clearTimeout(realignTimer);
      consumePreemptedFocus();
      vv?.removeEventListener('resize', onViewportUpdate);
      vv?.removeEventListener('scroll', onViewportUpdate);
      window.removeEventListener('resize', onViewportUpdate);
      window.removeEventListener('scroll', onWindowScroll);
      document.removeEventListener('focus', onFocus, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchCancel);
      container.style.removeProperty('--keyboard-inset');
      reader.destroy();
    };
  }, [containerRef, open]);
}
