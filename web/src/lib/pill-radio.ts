// The one place that knows a one-choice pill group is a radio group (#8335).
// A pill in it is role="radio" with aria-checked, a pill in a group that takes
// several is a toggle button with aria-pressed. Keys and tab stop follow the
// ARIA APG radio group pattern: arrows move the choice, Tab leaves in one stop
// (roving tabindex). https://www.w3.org/WAI/ARIA/apg/patterns/radio/
import { getContext, setContext } from 'svelte';
import type { Attachment } from 'svelte/attachments';

const KEY = Symbol('pill-group');

// FilterGroup tells its pills which kind it is.
export function provideGroupKind(kind: { readonly radio: boolean }): void {
  setContext(KEY, kind);
}

export function inRadioGroup(): boolean {
  return getContext<{ radio: boolean } | undefined>(KEY)?.radio ?? false;
}

function attrOf(button: Element): 'aria-checked' | 'aria-pressed' {
  return button.getAttribute('role') === 'radio'
    ? 'aria-checked'
    : 'aria-pressed';
}

export function isPicked(button: Element): boolean {
  return button.getAttribute(attrOf(button)) === 'true';
}

// For the code that sets a pick on drawn buttons: the right attribute for the
// pill's kind, and the tab stop follows.
export function setPicked(button: Element, on: boolean): void {
  button.setAttribute(attrOf(button), String(on));
  const group = button.closest<HTMLElement>('[role=radiogroup]');
  if (group) roveTabStop(group);
}

const radiosOf = (group: HTMLElement) => [
  ...group.querySelectorAll<HTMLElement>('[role=radio]'),
];

const canLand = (b: HTMLElement) =>
  b.getAttribute('aria-disabled') !== 'true' &&
  !(b as HTMLButtonElement).disabled &&
  !b.closest('[hidden]') &&
  !b.hidden;

// The checked radio is the one tab stop; with none checked, the first.
function roveTabStop(group: HTMLElement): void {
  const all = radiosOf(group);
  const stop =
    all.find((b) => b.getAttribute('aria-checked') === 'true' && canLand(b)) ??
    all.find(canLand);
  for (const b of all) b.tabIndex = b === stop ? 0 : -1;
}

function onKeydown(group: HTMLElement, e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const from = (e.target as Element).closest<HTMLElement>('[role=radio]');
  if (!from || !group.contains(from)) return;
  const all = radiosOf(group).filter((b) => canLand(b) || b === from);
  const at = all.indexOf(from);
  let next: HTMLElement | undefined;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown')
    next = all[(at + 1) % all.length];
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
    next = all[(at - 1 + all.length) % all.length];
  else if (e.key === 'Home') next = all[0];
  else if (e.key === 'End') next = all[all.length - 1];
  if (!next) return;
  e.preventDefault();
  if (next === from) return;
  next.focus();
  next.click();
}

// The focused radio can be hidden under the user: All gives way to the value
// every result shares (#8585). The browser drops that focus to the page, so
// the group remembers who had it and hands it to the checked one.
function focusKeeper(group: HTMLElement) {
  let held: HTMLElement | null = null;
  const take = (e: FocusEvent) => {
    held = e.target as HTMLElement;
  };
  // A blur of a radio still on screen is the user leaving.
  const leave = (e: FocusEvent) => {
    if (!(e.target as HTMLElement).hidden) held = null;
  };
  group.addEventListener('focusin', take);
  group.addEventListener('focusout', leave);
  return {
    follow() {
      if (!held?.hidden) return;
      const at = document.activeElement;
      if (at !== held && at !== document.body) return;
      radiosOf(group)
        .find((b) => b.getAttribute('aria-checked') === 'true' && canLand(b))
        ?.focus();
    },
    stop() {
      group.removeEventListener('focusin', take);
      group.removeEventListener('focusout', leave);
    },
  };
}

// On the radiogroup element: arrow keys, and a tab stop kept right as the pick
// changes (by Svelte or by the page's own code) or pills come and go.
export const radioGroup: Attachment<HTMLElement> = (group) => {
  const keys = (e: KeyboardEvent) => onKeydown(group, e);
  group.addEventListener('keydown', keys);
  const focus = focusKeeper(group);
  const watch = new MutationObserver(() => {
    roveTabStop(group);
    focus.follow();
  });
  watch.observe(group, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-checked', 'aria-disabled', 'hidden', 'disabled'],
  });
  roveTabStop(group);
  return () => {
    group.removeEventListener('keydown', keys);
    watch.disconnect();
    focus.stop();
  };
};
