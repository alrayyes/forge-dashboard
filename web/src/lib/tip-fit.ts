// Keeps an explanation inside the screen (#6402). The wait chip's tip and a
// locked button's reason hang from their control's right edge, so beside a
// control near the left of a phone they ran off it. The CI pill's popover
// places itself with the same sum (ci-pill-tip.ts).

const MARGIN = 8;

/** How far to move a box sideways so it sits inside the width. */
export function sidewaysShift(
  box: { left: number; right: number },
  width: number,
): number {
  const shift = Math.min(0, width - MARGIN - box.right);
  return box.left + shift < MARGIN ? MARGIN - box.left : shift;
}

const HOSTS = '.wait-chip, .row-action-locked';
const TIPS = ':scope > .wait-chip-tip, :scope > .row-action-reason';

// `translate` leaves `transform` to the stylesheet, which animates it.
function fit(event: Event): void {
  if (!(event.target instanceof Element)) return;
  const tip = event.target.closest(HOSTS)?.querySelector<HTMLElement>(TIPS);
  if (!tip) return;
  tip.style.translate = '';
  const shift = sidewaysShift(
    tip.getBoundingClientRect(),
    document.documentElement.clientWidth,
  );
  if (shift !== 0) tip.style.translate = `${shift}px`;
}

/**
 * Places each tip as the pointer or focus reaches its control. One listener on
 * the document, so rows that are redrawn need no wiring. Returns what undoes it.
 */
export function listenTipFit(): () => void {
  document.addEventListener('pointerover', fit);
  document.addEventListener('focusin', fit);
  return () => {
    document.removeEventListener('pointerover', fit);
    document.removeEventListener('focusin', fit);
  };
}
