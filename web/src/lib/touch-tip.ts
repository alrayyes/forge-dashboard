// One mechanism for every tooltip a finger opens (#8308). Touch browsers
// stick :hover after a tap, so a CSS tooltip stays open until the next tap. A
// tip opened by touch or pen now stays after the finger lifts, closes four
// seconds after the last touch, and closes at once on a tap outside it, a
// scroll or Escape. Mouse and keyboard never reach it: they keep :hover,
// :focus-within and tip-dismiss.ts (WCAG 1.4.13). pointerleave and touchend do
// not close it: the finger lifting is how a tip is read, so closing there
// would hide it as it appears.
//
// A family says how its tip shows and hides; this module decides when.
// Families driven by CSS use cssTouchTip (data-tip-touch, see "Shared tooltip
// rules" in style.css); the others pass their own show and hide.

export const TOUCH_TIP_MS = 4000;

export interface TipTimers {
  set(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clear(id: ReturnType<typeof setTimeout>): void;
}

const realTimers: TipTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id),
};

export function tipTimer(
  hide: () => void,
  ms = TOUCH_TIP_MS,
  timers: TipTimers = realTimers,
) {
  let id: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (id !== undefined) timers.clear(id);
    id = undefined;
  };
  return {
    arm() {
      cancel();
      id = timers.set(() => {
        id = undefined;
        hide();
      }, ms);
    },
    cancel,
  };
}

export interface TipView {
  show(): void;
  hide(): void;
}

const isTouch = (e: PointerEvent) =>
  e.pointerType === 'touch' || e.pointerType === 'pen';

// Only one tip is open by touch at a time. `held` is where its host sat when
// the page last scrolled itself to keep it there.
let open: {
  host: HTMLElement;
  close: () => void;
  held?: { top: number; left: number };
} | null = null;

// A page that scrolls to hold a pressed control still calls this afterwards: a
// scroll that left the host where it was is not the reader scrolling away.
export function keepTipThroughScroll(): void {
  if (open) open.held = open.host.getBoundingClientRect();
}

// Within a pixel: a scroll lands on whole pixels.
function stillHeld(): boolean {
  if (!open?.held) return false;
  const now = open.host.getBoundingClientRect();
  return (
    Math.abs(now.top - open.held.top) <= 1 &&
    Math.abs(now.left - open.held.left) <= 1
  );
}

// A host removed from the page while its tip is open (a row re-rendered) can
// never get its own close, so drop the reference rather than keep it alive.
function forgetDetached(): void {
  if (open && open.host.isConnected === false) open.close();
}
// The document the listeners sit on. Bound per document, so a page that swaps
// its document (a test, an iframe) never keeps listeners on the old one.
let boundDoc: Document | null = null;
let unbindDoc: (() => void) | null = null;
// How many live touchTips share the document listeners. The last one to be
// cleaned up takes them off, so unmounting a page leaves nothing on document.
let users = 0;
// Bumped by the reset, so a tip from before it can't release a newer count.
let epoch = 0;

function bindDocument(): void {
  if (typeof document === 'undefined') return;
  if (boundDoc === document) return;
  unbindDoc?.();
  const doc = document;
  const onDown = (e: PointerEvent) => {
    forgetDetached();
    if (open && !open.host.contains(e.target as Node | null)) open.close();
  };
  const onScroll = () => {
    if (!stillHeld()) open?.close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    open.close();
    // The tip took this Escape, so a dialog behind it stays open.
    e.preventDefault();
    e.stopPropagation();
  };
  doc.addEventListener('pointerdown', onDown, true);
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  doc.addEventListener('keydown', onKey, true);
  boundDoc = doc;
  unbindDoc = () => {
    doc.removeEventListener('pointerdown', onDown, true);
    doc.removeEventListener('scroll', onScroll, true);
    doc.removeEventListener('keydown', onKey, true);
  };
}

// Test seam: close the open tip and unbind the document listeners, so one
// test's state never reaches the next. The next touchTip binds again.
export function resetTouchTips(): void {
  open?.close();
  open = null;
  unbindDoc?.();
  unbindDoc = null;
  boundDoc = null;
  users = 0;
  epoch += 1;
}

function releaseDocument(): void {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  unbindDoc?.();
  unbindDoc = null;
  boundDoc = null;
}

export function touchTip(
  host: HTMLElement,
  view: TipView,
  timers: TipTimers = realTimers,
): () => void {
  bindDocument();
  users += 1;
  const born = epoch;
  let released = false;
  let pressed = false;
  const close = () => {
    timer.cancel();
    pressed = false;
    if (open?.host === host) open = null;
    view.hide();
  };
  const timer = tipTimer(close, TOUCH_TIP_MS, timers);
  const touch = (arm: boolean) => (e: Event) => {
    if (!isTouch(e as PointerEvent)) return;
    forgetDetached();
    if (open && open.host !== host) open.close();
    open = { host, close };
    view.show();
    if (arm) timer.arm();
    else timer.cancel();
  };
  const onOver = touch(true);
  const onDown = (e: Event) => {
    pressed = true;
    touch(false)(e);
  };
  const onUp = (e: Event) => {
    pressed = false;
    touch(true)(e);
  };
  const onMove = (e: Event) => (pressed ? touch(false)(e) : onOver(e));
  const events: [string, (e: Event) => void][] = [
    ['pointerover', onOver],
    ['pointerdown', onDown],
    ['pointermove', onMove],
    ['pointerup', onUp],
    ['pointercancel', onUp],
  ];
  for (const [type, fn] of events) host.addEventListener(type, fn);
  return () => {
    for (const [type, fn] of events) host.removeEventListener(type, fn);
    if (open?.host === host) close();
    if (released) return;
    released = true;
    if (born === epoch) releaseDocument();
  };
}

// For tips CSS shows: data-tip-touch opens it, and closing marks it dismissed
// only while a stuck :hover or focus would otherwise keep it open.
//
// It also frees a dismissed tip for later mouse and keyboard use: once the
// pointer and focus have both left the host, data-tip-dismissed goes (the same
// reopen tip-dismiss.ts does after Escape), or a tip the timer closed under a
// stuck :hover would stay hidden for good (WCAG 1.4.13, persistent).
export function cssTouchTip(
  host: HTMLElement,
  timers: TipTimers = realTimers,
): () => void {
  const reopen = () => {
    if (!host.matches(':hover, :focus-within')) {
      host.removeAttribute('data-tip-dismissed');
    }
  };
  const onFocusOut = () => queueMicrotask(reopen);
  host.addEventListener('pointerleave', reopen);
  host.addEventListener('focusout', onFocusOut);
  const stop = touchTip(
    host,
    {
      show() {
        host.removeAttribute('data-tip-dismissed');
        host.setAttribute('data-tip-touch', '');
      },
      hide() {
        host.removeAttribute('data-tip-touch');
        if (host.matches(':hover, :focus-within')) {
          host.setAttribute('data-tip-dismissed', '');
        }
      },
    },
    timers,
  );
  return () => {
    stop();
    host.removeEventListener('pointerleave', reopen);
    host.removeEventListener('focusout', onFocusOut);
  };
}
