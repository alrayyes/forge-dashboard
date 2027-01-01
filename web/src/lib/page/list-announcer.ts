import { MERGE_AVAILABLE } from '../wait-chip.js';

const SAID_MS = 10_000;

// A polite status for sighted-less readers: rows were added, removed or
// moved. One line per applied change, never per poll and never for a row
// changed in place.
export function createListAnnouncer(region: HTMLElement | null) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function say(text: string) {
    if (!region) return;
    region.replaceChildren(document.createTextNode(text));
    clearTimeout(timer);
    timer = setTimeout(() => region.replaceChildren(), SAID_MS);
  }
  function listUpdated(diff: {
    added: number;
    removed: number;
    moved: number;
  }) {
    const parts: string[] = [];
    if (diff.added > 0) parts.push(`${diff.added} added`);
    if (diff.removed > 0) parts.push(`${diff.removed} removed`);
    if (parts.length === 0 && diff.moved > 0) parts.push('reordered');
    if (parts.length > 0) say(`List updated: ${parts.join(', ')}`);
  }
  return { say, listUpdated, destroy: () => clearTimeout(timer) };
}

function hasWaitChip(row: HTMLElement): boolean {
  return !!row.querySelector(
    '.merge-wait, .wait-chip:not([data-state=stopped])',
  );
}

// A person on a row whose Merge was a wait and now is a button hears it
// once; a row nobody is on stays quiet (#4528). A CI wait draws no chip,
// the pill says it, so the drawn rows that waited are remembered (#5886).
export function createUnlockWatch(deps: {
  // Which of these rows are unarmed and waiting, on CI or on the forge. Asking
  // starts a row's status-unknown clock, so only drawn rows are asked about.
  unarmedWaits: (keys: ReadonlySet<string>) => ReadonlySet<string>;
  say: (text: string) => void;
}) {
  let waited = new Set<string>();
  return {
    // The key of the row that holds focus and is waiting, or null. Read
    // before the list is drawn again, which can drop focus.
    before(container: HTMLElement): string | null {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !container.contains(active))
        return null;
      const row = active.closest<HTMLElement>('.row');
      const key = row?.dataset.prKey;
      return row && key && (hasWaitChip(row) || waited.has(key)) ? key : null;
    },
    after(container: HTMLElement, key: string | null) {
      if (!key) return;
      const row = Array.from(
        container.querySelectorAll<HTMLElement>('.row'),
      ).find((r) => r.dataset.prKey === key);
      if (
        !row ||
        hasWaitChip(row) ||
        deps.unarmedWaits(new Set([key])).has(key)
      )
        return;
      if (row.querySelector('button[id^="merge-arm-"]'))
        deps.say(MERGE_AVAILABLE);
    },
    drawn(container: HTMLElement) {
      const rows = container.querySelectorAll<HTMLElement>('.row[data-pr-key]');
      const keys = Array.from(rows, (row) => row.dataset.prKey ?? '');
      waited = new Set(deps.unarmedWaits(new Set(keys)));
    },
  };
}

// A refused Cancel auto-merge: if a pending chip holds focus in place of
// the toggle (the row's own switch stays busy and focused now, #6508), it goes
// before the toggle is drawn again. With no chip of its
// own on the row nothing else catches it, so the toggle gets it back (#5886).
export function keepCancelFocus(key: string, draw: () => void) {
  const slot = 'cancel-auto-merge';
  const active = document.activeElement;
  const held =
    active instanceof HTMLElement && active.dataset.focusSlot === slot;
  draw();
  if (held && document.activeElement === document.body)
    document
      .querySelector<HTMLElement>(
        `#pr-rows .row[data-pr-key="${CSS.escape(key)}"] button[data-focus-slot="${slot}"]`,
      )
      ?.focus({ preventScroll: true });
}
