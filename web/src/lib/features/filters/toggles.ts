// The bar's toggle buttons: the quick filter pills (#678, #3734) and the
// segmented filters (#1455).

import type { PillGroup } from '#lib/data/pill-groups.js';
import { isPicked, setPicked } from '#lib/ui/pill-radio.js';
import { isLocked, showChoiceReason } from './choice-reason.js';
import { shownPick } from './offers.js';

export type TogglesPage = {
  // What each pill group has picked on this page.
  pillPicks: () => Record<PillGroup, string>;
  setPill: (group: PillGroup, value: string) => void;
  // Around a changed pick, in this order.
  resetBoards: () => void;
  updateOptions: () => void;
  save: () => void;
  render: () => void;
};

// Whether `value` is only shown, standing in for All with nothing picked.
const isShared = (
  holder: HTMLElement | null,
  value: string | undefined,
  picked: string,
  all: string,
): boolean => picked === all && value === holder?.dataset.shared;

export function createToggles(page: TogglesPage) {
  // Read each time: a forge a read adds draws a pill after mount (#3978).
  function syncQuickPills() {
    // The issues page has no pull-request-only pills, and they don't
    // filter issues, so they are not what's in effect there (#827).
    const picks = page.pillPicks();
    for (const b of document.querySelectorAll<HTMLButtonElement>(
      '.quick-pill',
    )) {
      const holder = b.closest<HTMLElement>('[data-group]');
      const pick = picks[holder?.dataset.group as PillGroup];
      setPicked(b, b.dataset.pill === shownPick(holder, pick, 'all'));
    }
  }

  function pressPill(b: HTMLButtonElement) {
    // A choice that matches nothing and can't be picked says why instead
    // (#7341).
    if (isLocked(b)) return showChoiceReason(b);
    const holder = b.closest<HTMLElement>('[data-group]');
    const group = holder?.dataset.group as PillGroup;
    // The value shown in place of All is no pick: pressing it saves nothing.
    if (isShared(holder, b.dataset.pill, page.pillPicks()[group], 'all'))
      return;
    // The behind chip is a switch: pressing it again clears it (#4624).
    const off = b.dataset.pill === 'behind-base' && isPicked(b);
    page.setPill(group, off ? 'all' : (b.dataset.pill ?? 'all'));
    page.resetBoards();
    page.updateOptions();
    page.save();
    syncQuickPills();
    page.render();
  }

  // Any plus the choices. The pick is saved with the page's other filters;
  // `get` and `set` say where it lives, `reset` which boards go back to their
  // first page.
  function wireSegment(
    groupClass: string,
    attr: string,
    get: () => string | undefined,
    set: (value: string) => void,
    reset: () => void,
  ): () => void {
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        `.${groupClass} [data-${attr}]`,
      ),
    );
    const holderOf = (b: HTMLElement) =>
      b.closest<HTMLElement>(`.${groupClass}`);
    function sync() {
      const picked = get() || 'any';
      for (const b of buttons)
        setPicked(b, b.dataset[attr] === shownPick(holderOf(b), picked, 'any'));
    }
    for (const b of buttons) {
      b.addEventListener('click', () => {
        const picked = get() || 'any';
        if (isShared(holderOf(b), b.dataset[attr], picked, 'any')) return;
        set(b.dataset[attr] ?? 'any');
        reset();
        page.updateOptions();
        page.save();
        sync();
        page.render();
      });
    }
    sync();
    return sync;
  }

  return { syncQuickPills, pressPill, wireSegment };
}
