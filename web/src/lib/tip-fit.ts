// Keeps an explanation inside the screen (#6402). The wait chip's tip and a
// locked button's reason hang from their control's right edge, so beside a
// control near the left of a phone they ran off it. The CI pill's popover
// places itself with the same sum (ci-pill-tip.ts).

const MARGIN = 8;

type Span = { left: number; right: number };

/** How far to move a box sideways so it sits inside the bounds. */
export function sidewaysShift(box: Span, bounds: Span): number {
  const shift = Math.min(0, bounds.right - MARGIN - box.right);
  const start = bounds.left + MARGIN;
  return box.left + shift < start ? start - box.left : shift;
}

/**
 * The part of the screen the tip can be seen in: the viewport, narrowed by
 * every ancestor that clips sideways, as the board's card does.
 */
function visibleSpan(tip: Element): Span {
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (let a = tip.parentElement; a; a = a.parentElement) {
    if (getComputedStyle(a).overflowX === 'visible') continue;
    const clip = a.getBoundingClientRect();
    left = Math.max(left, clip.left);
    right = Math.min(right, clip.right);
  }
  return { left, right };
}

const HOSTS = '.wait-chip, .row-action-locked';
const TIPS = ':scope > .wait-chip-tip, :scope > .row-action-reason';

// `translate` leaves `transform` to the stylesheet, which animates it.
function place(host: Element): void {
  const tip = host.querySelector<HTMLElement>(TIPS);
  if (!tip) return;
  tip.style.translate = '';
  const shift = sidewaysShift(tip.getBoundingClientRect(), visibleSpan(tip));
  if (shift !== 0) tip.style.translate = `${shift}px`;
}

function reached(event: Event): void {
  if (!(event.target instanceof Element)) return;
  const host = event.target.closest(HOSTS);
  if (host) place(host);
}

// A turned phone moves the control under an open tip. Wait a frame, so the
// page's own resize work has moved what it moves.
function resized(): void {
  requestAnimationFrame(() => {
    for (const host of document.querySelectorAll(HOSTS)) {
      if (host.matches(':hover, :focus-within')) place(host);
    }
  });
}

/**
 * Places each tip as the pointer or focus reaches its control, and again when
 * the window changes size. Listeners on the document, so rows that are redrawn
 * need no wiring. Returns what undoes it.
 */
export function listenTipFit(): () => void {
  document.addEventListener('pointerover', reached);
  document.addEventListener('focusin', reached);
  window.addEventListener('resize', resized);
  return () => {
    document.removeEventListener('pointerover', reached);
    document.removeEventListener('focusin', reached);
    window.removeEventListener('resize', resized);
  };
}
