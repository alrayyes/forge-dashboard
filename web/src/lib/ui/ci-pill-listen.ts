// What a CI pill listens for, once per element: a click on a pill that has an
// opener opens the pipeline, and the caller's own listeners (`wire`) are added
// alongside. The popover a button pill shows on hover and focus is wired in
// ci-pill-tip.ts; it only repeats what the pill's name says, and it is hidden
// from a screen reader (WCAG 1.4.13, hoverable, dismissible and persistent:
// https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html).

const listening = new WeakSet<HTMLElement>();

export function listenCiPill(
  element: HTMLElement,
  onopen?: (button: HTMLElement) => void,
  wire?: (pill: HTMLElement) => void,
) {
  if (listening.has(element)) return;
  listening.add(element);
  if (onopen) element.addEventListener('click', () => onopen(element));
  wire?.(element);
}
