// What a CI pill listens for, once per element: a click on a pill that has an
// opener opens the pipeline, and the caller's own listeners (`wire`) are added
// alongside.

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
