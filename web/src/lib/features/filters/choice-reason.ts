import { NO_MATCH_REASON } from './offers.js';

// A choice that matches nothing and must not be pressed, Forge, says
// aria-disabled instead of disabled so it keeps focus (#7341). Pressing it does
// nothing to the filter; the reason shows as a note beside its group, for
// touch users who have no hover title.
export function isLocked(button: Element): boolean {
  return button.getAttribute('aria-disabled') === 'true';
}

const NOTE_ID = 'filter-no-match-note';

// One note at a time, taken away by a press elsewhere, Escape, or focus
// leaving the choice.
export function showChoiceReason(button: HTMLElement): void {
  const doc = button.ownerDocument;
  doc.getElementById(NOTE_ID)?.remove();
  const note = doc.createElement('p');
  note.id = NOTE_ID;
  note.className = 'filter-note';
  note.setAttribute('role', 'status');
  note.textContent = NO_MATCH_REASON;
  const holder = button.closest('.filter-group, .segment') ?? button;
  holder.after(note);

  const dismiss = () => {
    note.remove();
    doc.removeEventListener('pointerdown', dismiss, true);
    doc.removeEventListener('keydown', onKey, true);
    button.removeEventListener('focusout', dismiss);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') dismiss();
  };
  doc.addEventListener('pointerdown', dismiss, true);
  doc.addEventListener('keydown', onKey, true);
  button.addEventListener('focusout', dismiss);
}
