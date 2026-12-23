// The state of an on/off filter button (FilterToggle, #8334) is its
// aria-pressed. Code that wires a toggle by id reads and writes it here, so
// nothing reaches for a checkbox's .checked.

export function isOn(el: Element | null): boolean {
  return el?.getAttribute('aria-pressed') === 'true';
}

export function setOn(el: Element | null, on: boolean): void {
  el?.setAttribute('aria-pressed', String(on));
}
