// A pill's explanation (the item's title and what the pill does), shown when
// the pill has keyboard focus. The native
// title only shows on hover, so a keyboard reader never saw it. The tip is
// the pill's sibling inside a host, hidden by the stylesheet until focus lands
// on the pill by keyboard (:focus-visible at the moment of focus), and the
// pill is described by it. It stays out of the
// pill so the pill's visible text still sits inside its accessible name
// (WCAG 2.5.3). Escape hides it without moving focus (WCAG 1.4.13), and it
// comes back on the next focus.
// https://github.com/alrayyes/forge-dashboard/issues/3999

import { touchTip } from './touch-tip';

/** True when a pill has a title to show: not missing, and not only blanks. */
export const hasPillTitle = (title: string | undefined) => !!title?.trim();

/**
 * What a pill says on hover and under focus: the item's title first, then the
 * line saying what the pill does. A title that is missing or only blanks is
 * left out, so the line stands alone with no empty row (#4326). The title is
 * text: it is set with textContent and the title attribute, never as markup.
 */
export function pillHoverText(title: string | undefined, line: string) {
  const clean = title?.replace(/\s+/g, ' ').trim();
  return clean ? `${clean}\n${line}` : line;
}

/** The attribute the stylesheet reads to show the tip. */
const TIP_SHOWN = 'data-tip-shown';

// The three things a tip does, for the components that draw one: ItemPill.svelte
// and the rows' ReviewPill.svelte.

/**
 * Decided when focus lands: a key press later makes any focused element
 * :focus-visible, which would show a tip the reader never asked for.
 */
export function showPillTip(pill: Element, host: Element) {
  if (pill.matches(':focus-visible')) openTip(host);
}

/** How close to the window's edge a tip may sit. */
const EDGE = 8;

// A tip opens rightwards from its pill, and a pill can sit anywhere along a
// title's chips (#8473), so one that would run off the window is moved back.
// Anchor positioning would do it in CSS, but is not Baseline yet.
function openTip(host: Element) {
  host.setAttribute(TIP_SHOWN, '');
  const tip = host.querySelector<HTMLElement>('.pill-tip');
  if (!tip) return;
  tip.style.translate = '';
  const { left, right } = tip.getBoundingClientRect();
  const over = right - (document.documentElement.clientWidth - EDGE);
  if (over > 0) tip.style.translate = `${-Math.min(over, left - EDGE)}px`;
}

export function hidePillTip(host: Element) {
  host.removeAttribute(TIP_SHOWN);
}

export function dismissPillTip(host: Element, event: KeyboardEvent) {
  if (event.key !== 'Escape' || !host.hasAttribute(TIP_SHOWN)) return;
  host.removeAttribute(TIP_SHOWN);
  // Escape closes the dialog the pill may sit in; this press only closes the tip.
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Touch opens the tip too, and closes it by itself (touch-tip.ts, #8308):
 * `{@attach touchPillTip}` on the host. Keyboard focus keeps its own path above.
 */
export const touchPillTip = (host: HTMLElement) =>
  touchTip(host, {
    show: () => openTip(host),
    hide: () => host.removeAttribute(TIP_SHOWN),
  });

/** Focuses the pill itself, whether or not a tip's host wraps it. */
export function focusPill(node: HTMLElement | undefined) {
  const pill = node?.classList.contains('pill-tip-host')
    ? node.firstElementChild
    : node;
  if (pill instanceof HTMLElement) pill.focus();
}
