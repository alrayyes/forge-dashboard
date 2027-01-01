// Keeps an explanation inside what the reader can see of it. The wait chip's
// tip hangs from its control's right edge, so beside a control near the left of
// a phone it ran off it (#6402). A pill's or a date's tip opens rightwards, and
// near the right edge of a board it ran past that (#8473, #9286, #9294).
// The rows place a tip as they open it (tip-shift.ts); a tip the stylesheet
// opens under the mouse, and one still open when the window changes size, are
// placed here. Anchor positioning would do it in CSS, but is not Baseline yet.
// Nothing the rows import may import this: the build then regroups its chunks
// and the changelog page's first load goes over its budget.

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

const HOSTS = '.wait-chip, .when-tip-host, .pill-tip-host';
const TIPS = ':scope > :is(.wait-chip-tip, .when-tip, .pill-tip)';

// A hidden tip has no box to measure.
function fitTip(tip: HTMLElement): void {
  // `translate` leaves `transform` to the stylesheet, which animates it.
  tip.style.translate = '';
  const box = tip.getBoundingClientRect();
  if (box.width === 0) return;
  const shift = sidewaysShift(box, visibleSpan(tip));
  if (shift !== 0) tip.style.translate = `${shift}px`;
}

function place(host: Element): void {
  const tip = host.querySelector<HTMLElement>(TIPS);
  if (tip) fitTip(tip);
}

function reached(event: Event): void {
  if (!(event.target instanceof Element)) return;
  const host = event.target.closest(HOSTS);
  if (host) place(host);
}

// A turned phone moves the control under an open tip. A finger's tip has no
// hover or focus to find it by, so data-tip-shown is asked for too. Wait a
// frame, so the page's own resize work has moved what it moves.
function resized(): void {
  requestAnimationFrame(() => {
    for (const host of document.querySelectorAll(HOSTS)) {
      if (host.matches(':hover, :focus-within, [data-tip-shown]')) place(host);
    }
  });
}

// A number's tip under a mouse is opened by CSS alone, so no handler of the
// pill's hears Escape when focus is elsewhere. It closes without the pointer
// moving, and opens again once the pointer has left (WCAG 1.4.13, #9298).
function escaped(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  const host = document.querySelector(
    '.ref-host:hover:not([data-tip-dismissed])',
  );
  // With no tip on screen the press belongs to someone else.
  if (!host?.querySelector(TIPS)?.getBoundingClientRect().width) return;
  host.setAttribute('data-tip-dismissed', '');
  host.removeAttribute('data-tip-shown');
  host.addEventListener(
    'pointerleave',
    () => host.removeAttribute('data-tip-dismissed'),
    { once: true },
  );
  // Escape also closes a dialog the pill may sit in; this press closes the tip.
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Places each tip as the pointer or focus reaches its control, and again when
 * the window changes size, and closes a hovered number's tip on Escape.
 * Listeners on the document, so rows that are redrawn need no wiring. Returns
 * what undoes it.
 */
export function listenTipFit(): () => void {
  document.addEventListener('pointerover', reached);
  document.addEventListener('focusin', reached);
  window.addEventListener('resize', resized);
  // Captured, so a dialog or pill handler never sees a press that was spent here.
  document.addEventListener('keydown', escaped, true);
  return () => {
    document.removeEventListener('pointerover', reached);
    document.removeEventListener('focusin', reached);
    window.removeEventListener('resize', resized);
    document.removeEventListener('keydown', escaped, true);
  };
}
