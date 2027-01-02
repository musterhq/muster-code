/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/useInlineActionConfirm.ts at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: a two-click confirm in place of a dialog. The first click arms the control ("Confirm merge?"); the second runs
 * it. It disarms after 3 seconds, on Esc, on a click anywhere else, when the window loses focus, and when the scope
 * (the pull request) changes.
 */
import {useState, type MouseEvent} from 'react';

export const INLINE_CONFIRM_TIMEOUT_MS = 3000;

interface ArmedAction {
  readonly scopeKey: string;
  readonly action: string;
  readonly element: HTMLElement;
  // Stable per arming, so React attaches it once. Detaching it (disarm, scope change, or the
  // armed element unmounting) removes the listeners and disarms.
  readonly ref: (node: HTMLElement | null) => (() => void) | undefined;
}

export function useInlineConfirm(scopeKey: string) {
  const [armed, setArmed] = useState<ArmedAction | null>(null);
  if (armed !== null && armed.scopeKey !== scopeKey) setArmed(null);
  const active = armed?.scopeKey === scopeKey ? armed : null;

  const arm = (action: string, element: HTMLElement) => {
    const entry: ArmedAction = {
      scopeKey,
      action,
      element,
      ref: node => {
        if (node === null) return undefined;
        const controller = new AbortController();
        const {signal} = controller;
        const release = () => setArmed(current => (current === entry ? null : current));
        // The button's own window: a pop-out window is another one.
        const doc = node.ownerDocument;
        const view = doc.defaultView ?? window;
        const onPointerDown = (event: Event) => {
          if (event.target instanceof Node && !node.contains(event.target)) release();
        };
        const onKeyDown = (event: Event) => {
          if ((event as KeyboardEvent).key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          release();
        };
        doc.addEventListener('pointerdown', onPointerDown, {capture: true, signal});
        view.addEventListener('keydown', onKeyDown, {capture: true, signal});
        view.addEventListener('blur', release, {signal});
        const timeout = setTimeout(release, INLINE_CONFIRM_TIMEOUT_MS);
        return () => {
          controller.abort();
          // Also removed by hand, for environments whose listeners ignore `signal`.
          doc.removeEventListener('pointerdown', onPointerDown, {capture: true});
          view.removeEventListener('keydown', onKeyDown, {capture: true});
          view.removeEventListener('blur', release);
          clearTimeout(timeout);
          release();
        };
      },
    };
    setArmed(entry);
  };

  return {
    isArmed: (action: string) => active?.action === action,
    props: (action: string, onConfirm: () => void) => ({
      ref: active?.action === action ? active.ref : undefined,
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (active?.action === action && active.element === event.currentTarget) {
          setArmed(null);
          onConfirm();
        } else {
          arm(action, event.currentTarget);
        }
      },
      onBlur: () => setArmed(null),
    }),
  };
}
