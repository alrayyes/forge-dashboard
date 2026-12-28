// What the pointer holds still. Live updates land by themselves, and a row
// must not move under a mouse, pen or finger that is about to press it.

import { modalDialogOpen } from './dom.js';

// A finger has no resting position, but a tap right after the list
// shifted lands on another row, and a list under a scrolling finger
// must not change. So rows wait for a moment after the last touch or
// touch-driven scroll.
const TOUCH_SETTLE_MS = 1000;

export function createPointerHold({
  lists,
  toasts,
  settle,
}: {
  lists: (HTMLElement | null)[];
  toasts: HTMLElement | null;
  // The claim may have ended: draw what was waiting, if nothing else holds it.
  settle: () => void;
}) {
  // The mouse or pen rests on a list: rows must not move under it, or the
  // click lands on a different row. A modal being open means the pointer
  // is on its backdrop, not the list.
  let pointerInList = false;
  // The claim passed from the list to a toast opening under the pointer.
  let claimedByToast = false;
  let touchMode = false;
  let lastTouchAt = 0;
  let ownScrollY = -1;
  let touchTimer: ReturnType<typeof setTimeout> | undefined;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  // Whether the last thing the user did was press a key. A tap or a click
  // leaves focus on the button it pressed, where the user can't see it, so
  // only focus moved by keyboard holds rows. Focus nothing has pressed for
  // (assistive technology, a script) counts as keyboard.
  let keyboard = true;
  function touchSettling(): boolean {
    return touchMode && Date.now() - lastTouchAt < TOUCH_SETTLE_MS;
  }
  function touched() {
    touchMode = true;
    lastTouchAt = Date.now();
    clearTimeout(touchTimer);
    touchTimer = setTimeout(settle, TOUCH_SETTLE_MS + 20);
  }
  // The pointer's claim ends when the page loses the user: an alt-tab
  // with the mouse still over the list must not hold the board for good.
  function releasePointer() {
    pointerInList = false;
    claimedByToast = false;
    settle();
  }
  // Everything added here is taken off again when the page goes.
  const stopListening: (() => void)[] = [];
  function listen(
    target: EventTarget | null,
    type: string,
    handler: (e: Event) => void,
    options?: AddEventListenerOptions,
  ) {
    target?.addEventListener(type, handler, options);
    stopListening.push(() =>
      target?.removeEventListener(type, handler, options),
    );
  }
  function within(target: EventTarget | null, el: HTMLElement | null): boolean {
    return target instanceof Node && !!el?.contains(target);
  }
  for (const list of lists) {
    const mark = (e: Event) => {
      if ((e as PointerEvent).pointerType !== 'touch') {
        pointerInList = true;
        claimedByToast = false;
        touchMode = false;
      }
    };
    listen(list, 'pointerenter', mark);
    listen(list, 'pointermove', mark);
    // A toast opening under a resting pointer takes it off the list
    // without the user moving; the toast keeps the claim instead.
    listen(list, 'pointerleave', (e) => {
      if (within((e as PointerEvent).relatedTarget, toasts))
        claimedByToast = true;
      else releasePointer();
    });
  }
  // Leaving the toast for anywhere but a list ends the claim.
  listen(toasts, 'pointerleave', (e) => {
    const to = (e as PointerEvent).relatedTarget;
    if (!lists.some((list) => within(to, list))) releasePointer();
  });
  // A toast removed under the pointer fires no pointerleave, so the claim
  // it holds ends here once no toast is left under the pointer.
  if (toasts) {
    const toastWatch = new MutationObserver(() => {
      if (claimedByToast && !toasts.querySelector(':hover')) releasePointer();
    });
    toastWatch.observe(toasts, { childList: true });
    stopListening.push(() => toastWatch.disconnect());
  }
  listen(
    document,
    'keydown',
    (e) => {
      const { key, ctrlKey, metaKey, altKey } = e as KeyboardEvent;
      // A modifier held with a click, or a browser shortcut, moves nothing.
      if (ctrlKey || metaKey || altKey || key === 'Shift') return;
      keyboard = true;
    },
    { capture: true },
  );
  listen(
    document,
    'pointerdown',
    () => {
      keyboard = false;
    },
    { passive: true, capture: true },
  );
  // A click can close a row's pop-up, which was holding the list.
  listen(
    document,
    'click',
    () => {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(settle, 0);
    },
    { capture: true },
  );
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    listen(
      document,
      type,
      (e) => {
        if ((e as PointerEvent).pointerType === 'touch') touched();
      },
      { passive: true, capture: true },
    );
  }
  listen(
    window,
    'scroll',
    () => {
      // The page's own scroll correction is not the user's finger.
      if (touchMode && window.scrollY !== ownScrollY) touched();
    },
    { passive: true },
  );
  listen(window, 'blur', releasePointer);
  listen(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden') releasePointer();
  });
  // A row's pop-up can close with no click: a label list closes on scroll and
  // resize. The list it held can take what waited.
  const popupWatch = new MutationObserver((changes) => {
    const closed = changes.some(
      ({ oldValue, target }) =>
        oldValue === 'true' &&
        (target as Element).getAttribute('aria-expanded') !== 'true',
    );
    if (closed) settle();
  });
  for (const list of lists) {
    if (!list) continue;
    popupWatch.observe(list, {
      subtree: true,
      attributeFilter: ['aria-expanded'],
      attributeOldValue: true,
    });
  }
  stopListening.push(() => popupWatch.disconnect());
  // A modal closing ends the pointer's claim on the list until it moves
  // again, and lifts the hold the modal put on the board. "close" doesn't
  // bubble, hence the capture.
  listen(
    document,
    'close',
    (e) => {
      if (!(e.target instanceof HTMLDialogElement)) return;
      pointerInList = false;
      setTimeout(settle, 0);
    },
    { capture: true },
  );

  return {
    restsOnList(): boolean {
      return (pointerInList && !modalDialogOpen()) || touchSettling();
    },
    movedByKeyboard: () => keyboard,
    // The page has just scrolled itself to here.
    scrolledTo(y: number) {
      ownScrollY = y;
    },
    stop() {
      for (const stop of stopListening) stop();
      clearTimeout(touchTimer);
      clearTimeout(clickTimer);
    },
  };
}
