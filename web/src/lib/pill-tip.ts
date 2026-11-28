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

let counter = 0;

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
export const TIP_SHOWN = 'data-tip-shown';

// The three things a tip does, for addPillTip and for ItemPill.svelte, which
// draws the same nodes itself.

/**
 * Decided when focus lands: a key press later makes any focused element
 * :focus-visible, which would show a tip the reader never asked for.
 */
export function showPillTip(pill: Element, host: Element) {
  if (pill.matches(':focus-visible')) host.setAttribute(TIP_SHOWN, '');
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
 * Wraps `pill` with a tip reading `text`: the pill is described by it and
 * Escape dismisses it. Returns the host to put where the pill would go.
 */
export function addPillTip(pill: HTMLElement, text: string) {
  const host = document.createElement('span');
  host.className = 'pill-tip-host';
  const tip = document.createElement('span');
  tip.className = 'pill-tip';
  tip.id = `pill-tip-${counter++}`;
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  host.append(pill, tip);
  pill.setAttribute('aria-describedby', tip.id);
  pill.addEventListener('focus', () => showPillTip(pill, host));
  pill.addEventListener('blur', () => hidePillTip(host));
  pill.addEventListener('keydown', (event) => dismissPillTip(host, event));
  return host;
}

/** Focuses the pill itself, whether or not a tip's host wraps it. */
export function focusPill(node: HTMLElement | undefined) {
  const pill = node?.classList.contains('pill-tip-host')
    ? node.firstElementChild
    : node;
  if (pill instanceof HTMLElement) pill.focus();
}
