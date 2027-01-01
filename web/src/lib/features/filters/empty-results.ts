// What a list says when the filters leave nothing, and what it offers to undo
// (#6126). A status pick stays picked when its last row leaves, so the message
// names it; each filter set gets its own reset, and nothing here changes a
// pick by itself.

import { type PillGroup, pillLabel } from '#lib/data/pill-groups.js';
import type { FilterChip } from './active-filters.js';

export type EmptyCause = {
  // What is set, as the chips say it: "CI Failing".
  label: string;
  // Said alone when this is the only thing set: "Nothing is failing".
  nothing?: string;
  // Said instead of anything else: this cause's answer isn't known.
  unread?: string;
  // The button's text.
  reset: string;
  clear: () => void;
  // Where focus goes once it is cleared, when the control is on screen.
  focus?: () => HTMLElement | null;
};

export type EmptyView = { text: string; resets: EmptyCause[] };

// An answer, not a failure: "Nothing is failing" is what the reader hoped for.
const NOTHING: Record<string, string> = {
  failing: 'Nothing is failing',
  running: 'Nothing is running',
  queued: 'Nothing is queued',
  passing: 'Nothing is passing',
  cancelled: 'Nothing is cancelled',
  'no-checks': 'Nothing is without checks',
  conflicting: 'Nothing is conflicting',
  'out-of-date': 'Nothing is out of date',
  'behind-base': 'Nothing is behind the base branch',
  ready: 'Nothing is ready',
  'needs-review': 'Nothing needs review',
  'review-requested': 'Nothing has a review requested',
};

const GROUP_RESET: Record<PillGroup, string> = {
  forge: 'Show all forges',
  ci: 'Show all CI states',
  merge: 'Show all merge states',
  review: 'Show all review states',
};

const GROUP_LABEL: Record<PillGroup, string> = {
  forge: 'Forge',
  ci: 'CI',
  merge: 'Merge',
  review: 'Review',
};

export function pillCause(
  group: PillGroup,
  pick: string,
  clear: () => void,
  focus?: () => HTMLElement | null,
): EmptyCause {
  return {
    label: `${GROUP_LABEL[group]} ${pillLabel(pick)}`,
    nothing: NOTHING[pick] ?? `Nothing is on ${pillLabel(pick)}`,
    reset: GROUP_RESET[group],
    clear,
    focus,
  };
}

// The chips of the active filters, as causes. A chip for something that shows
// more rather than less (drafts) cannot have emptied the list.
export function causesFromChips(
  chips: FilterChip[],
  selectedPill: (group: PillGroup) => HTMLElement | null,
): EmptyCause[] {
  const causes: EmptyCause[] = [];
  for (const chip of chips) {
    if (chip.narrows === false) continue;
    if (chip.pill) {
      const { group, pick } = chip.pill;
      causes.push(
        pillCause(group, pick, chip.clear, () => selectedPill(group)),
      );
    } else
      causes.push({
        label: chip.label,
        nothing: chip.nothing,
        unread: chip.unread,
        reset: `Clear ${chip.label}`,
        clear: chip.clear,
      });
  }
  return causes;
}

export function emptyView(noun: string, causes: EmptyCause[]): EmptyView {
  if (causes.length === 0)
    return { text: `No ${noun} match these filters.`, resets: [] };
  const unread = causes.find((c) => c.unread)?.unread;
  if (unread) return { text: unread, resets: causes };
  if (causes.length === 1 && causes[0].nothing)
    return { text: `${causes[0].nothing}.`, resets: causes };
  return {
    text: `No ${noun} match these filters: ${causes.map((c) => c.label).join(', ')}.`,
    resets: causes,
  };
}
