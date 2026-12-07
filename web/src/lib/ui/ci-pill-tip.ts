// The popover under a CI pill (#6059): when it is open and where it sits. The
// text is the model's (ci-pill-model.ts); CiPill.svelte draws it.
//
// It opens on hover and on keyboard focus, and Escape closes it for as long as
// the pointer or focus stays (WCAG 1.4.13, dismissible). The pointer may move
// onto it, because it is the pill's own child (hoverable). Nothing in it is
// needed to finish a task: the checks dialog the pill opens has every check.

/**
 * Whether the popover is open, from the two things that open it. `onChange`
 * is told only when that answer changes.
 */
export function ciTipState(onChange: (open: boolean) => void) {
  let hovered = false;
  let focused = false;
  let dismissed = false;
  let open = false;

  const sync = () => {
    // Escape holds until both the pointer and focus have gone.
    if (!hovered && !focused) dismissed = false;
    const next = (hovered || focused) && !dismissed;
    if (next === open) return;
    open = next;
    onChange(open);
  };

  return {
    hover(on: boolean) {
      hovered = on;
      sync();
    },
    focus(on: boolean) {
      focused = on;
      sync();
    },
    /** True when it closed the popover, so the caller keeps the key from the dialog. */
    escape() {
      if (!open) return false;
      dismissed = true;
      sync();

      return true;
    },
  };
}

type Box = { left: number; right: number; top: number; bottom: number };

const MARGIN = 8;

/**
 * Where the popover goes so it stays on the screen. `shift` moves it sideways
 * from the pill's left edge; `above` puts it over the pill when it would run
 * off the bottom and there is more room above. `pill` is the button's height.
 */
export function tipPlacement(
  tip: Box & { width: number; height: number },
  viewport: { width: number; height: number },
  pill: number,
): { shift: number; above: boolean } {
  let shift = 0;
  if (tip.right > viewport.width - MARGIN) {
    shift = viewport.width - MARGIN - tip.right;
  }
  if (tip.left + shift < MARGIN) shift = MARGIN - tip.left;

  const below = viewport.height - tip.top;
  const over = tip.top - pill;
  const above = tip.bottom > viewport.height - MARGIN && over > below;

  return { shift, above };
}

/**
 * Wires the hover, focus and Escape of one pill button, once. Focus opens it
 * only by keyboard (:focus-visible at the moment of focus), so a click does
 * not leave it open, and a touch never hovers: a tap opens the dialog. Escape
 * is heard on the document while it is open, so it closes a popover that only
 * the pointer opened, where the key goes to the page and not the pill. Returns
 * what undoes it, for when the pill goes while open.
 */
export function listenCiTip(
  pill: HTMLElement,
  onChange: (open: boolean) => void,
) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !state.escape()) return;
    // Escape may close a dialog the pill sits in; this press only closes the tip.
    e.preventDefault();
    e.stopPropagation();
  };
  const state = ciTipState((open) => {
    if (open) document.addEventListener('keydown', onKey, true);
    else document.removeEventListener('keydown', onKey, true);
    onChange(open);
  });
  pill.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'touch') state.hover(true);
  });
  pill.addEventListener('pointerleave', () => state.hover(false));
  pill.addEventListener('focus', () =>
    state.focus(pill.matches(':focus-visible')),
  );
  pill.addEventListener('blur', () => state.focus(false));
  // The press opens the pipeline over the pill, but the browser only reports
  // the pointer gone a moment later. Until then a popover nobody can see would
  // take the Escape meant for the dialog (#6121).
  pill.addEventListener('click', () => state.escape());

  // A pill released while open must not leave the key listener on the
  // document, or it swallows every later Escape, a dialog's included.
  return () => {
    state.hover(false);
    state.focus(false);
  };
}
