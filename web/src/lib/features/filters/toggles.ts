// The bar's toggle buttons: the quick filter pills (#678, #3734) and the
// segmented filters (#1455).
import { isLocked, showChoiceReason } from './choice-reason.js';
import type { PillGroup } from './pill-groups.js';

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

export function createToggles(page: TogglesPage) {
  // Read each time: a forge a read adds draws a pill after mount (#3978).
  function syncQuickPills() {
    // The issues page has no pull-request-only pills, and they don't
    // filter issues, so they are not what's in effect there (#827).
    const picks = page.pillPicks();
    for (const b of document.querySelectorAll<HTMLButtonElement>('.quick-pill'))
      b.setAttribute(
        'aria-pressed',
        String(
          b.dataset.pill ===
            picks[
              b.closest<HTMLElement>('[data-group]')?.dataset.group as PillGroup
            ],
        ),
      );
  }

  function pressPill(b: HTMLButtonElement) {
    // A choice that matches nothing and can't be picked says why instead
    // (#7341).
    if (isLocked(b)) return showChoiceReason(b);
    const group = b.closest<HTMLElement>('[data-group]')?.dataset
      .group as PillGroup;
    // The behind chip is a switch: pressing it again clears it (#4624).
    const off =
      b.dataset.pill === 'behind-base' &&
      b.getAttribute('aria-pressed') === 'true';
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
    function sync() {
      const picked = get() || 'any';
      for (const b of buttons)
        b.setAttribute('aria-pressed', String(b.dataset[attr] === picked));
    }
    for (const b of buttons) {
      b.addEventListener('click', () => {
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
