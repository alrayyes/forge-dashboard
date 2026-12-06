// What a CI pill listens for, once per element: a click on a pill that has an
// opener opens the pipeline, and the caller's own listeners (`wire`) are added
// alongside. Pills have no hover tip: what the counts mean is in the pill's
// name, and a tip that only a pointer can reach is not a way to read it
// (WCAG 1.4.13, https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html).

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
