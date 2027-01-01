// What the phone's chips say about the filters in effect, and what pressing one
// clears (#828). The controls are the page's, so it hands over how to clear each.

import {
  effectivePill,
  PILL_GROUP_LABELS,
  PILL_GROUP_NAMES,
  type PillGroup,
  pillLabel,
} from '#lib/data/pill-groups.js';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { type RefsChoice, refsChoiceLabel } from '../../data/row-matching.js';
import {
  choiceText,
  labelKey,
  type PickChoice,
  parsePick,
  repoName,
  toggleLabel,
} from '../../label-filter.js';
import { milestoneName } from './milestone-pick.js';
import { needsAnswer } from './needs.js';
import { pickGroup, refsKey } from './offers.js';

export type FilterChip = {
  label: string;
  // A repo or author chip also shows the logo or avatar.
  choice?: PickChoice;
  // A pill group's pick, so what an emptied list says can name it (#6126).
  pill?: { group: PillGroup; pick: string };
  // What an emptied list says for this chip: alone, or whatever else is set.
  nothing?: string;
  unread?: string;
  // False for a chip that shows more rows, not fewer.
  narrows?: boolean;
  clear: () => void;
};

function blockedChips(
  state: SharedFilterState,
  segment: (groupClass: string, attr: string) => void,
): FilterChip[] {
  const value = state.issue.blocked;
  if (!value) return [];
  const label = value === 'blocked' ? 'Blocked' : 'Can start';
  return [{ label, clear: () => segment('blocked-group', 'blocked') }];
}

export function activeFilterChips({
  state,
  pullsView,
  drafts,
  repoChoices,
  authorChoices,
  selectText,
  clear,
}: {
  state: SharedFilterState;
  pullsView: boolean;
  // Whether drafts are shown.
  drafts: boolean;
  repoChoices: PickChoice[];
  authorChoices: PickChoice[];
  // What a select calls the value picked in it.
  selectText: (col: string, value: string) => string;
  clear: {
    pill: (group: PillGroup) => void;
    picks: (
      key: 'repo' | 'author' | 'label' | 'milestone',
      next: string[],
    ) => void;
    select: (col: string) => void;
    segment: (groupClass: string, attr: string) => void;
    drafts: () => void;
  };
}): FilterChip[] {
  const chips: FilterChip[] = [];
  const shared = state.shared;
  // First, as the Show group is in the bar (#8877).
  if (shared.needs === 'you')
    chips.push({
      label: 'Needs you',
      ...needsAnswer(),
      clear: () => clear.segment('needs-group', 'needs'),
    });
  // One chip per active pill group, each clearing only its own group.
  for (const group of PILL_GROUP_NAMES) {
    const pick = effectivePill(state, group, !pullsView);
    if (pick === 'all') continue;
    chips.push({
      label: `${PILL_GROUP_LABELS[group]} ${pillLabel(pick)}`,
      pill: { group, pick },
      clear: () => clear.pill(group),
    });
  }
  const pickChips = (
    key: 'repo' | 'author',
    noun: string,
    choices: PickChoice[],
  ) => {
    const picked = parsePick(shared[key]);
    for (const value of picked) {
      const choice = choices.find((c) => labelKey(c.value) === value);
      const text = choice ? choiceText(choice) : repoName(value);
      chips.push({
        label: `${noun} ${text}`,
        choice: choice ?? {
          value,
          text,
          imageKind: key === 'repo' ? 'logo' : 'avatar',
        },
        clear: () =>
          clear.picks(
            key,
            picked.filter((p) => p !== value),
          ),
      });
    }
  };
  pickChips('repo', 'Repo', repoChoices);
  pickChips('author', 'Author', authorChoices);
  for (const name of parsePick(shared.label))
    chips.push({
      label: `Label ${name}`,
      clear: () =>
        clear.picks('label', toggleLabel(parsePick(state.shared.label), name)),
    });
  if (!pullsView)
    chips.push(
      ...milestoneChips(state, clear.picks),
      ...blockedChips(state, clear.segment),
    );
  if (shared.created)
    chips.push({
      label: `Created ${selectText('created', shared.created)}`,
      clear: () => clear.select('created'),
    });
  if (shared.updated)
    chips.push({
      label: `Updated ${selectText('updated', shared.updated)}`,
      clear: () => clear.select('updated'),
    });
  if (pullsView && state.pr.autoMerge)
    chips.push({
      label: `Auto-merge ${state.pr.autoMerge}`,
      clear: () => clear.segment('am-group', 'am'),
    });
  const refs = pickGroup(state, pullsView)[refsKey(pullsView)];
  if (refs)
    chips.push({
      label: refsChoiceLabel(pullsView, refs as RefsChoice),
      clear: () => clear.segment('refs-group', 'ref'),
    });
  if (shared.from === 'outside')
    chips.push({
      label: 'From outside contributors',
      clear: () => clear.segment('from-group', 'from'),
    });
  if (pullsView && drafts)
    chips.push({ label: 'Drafts shown', narrows: false, clear: clear.drafts });
  return chips;
}

// What would be seen of the chips. The page redraws them only when this changes,
// so a refresh doesn't replace a chip the reader is about to tap.
export function chipsSignature(chips: FilterChip[]): string {
  return chips.map((c) => `${c.label}|${c.choice?.imageUrl ?? ''}`).join('|');
}

// One chip for each picked milestone.
function milestoneChips(
  state: SharedFilterState,
  clear: (key: 'milestone', next: string[]) => void,
): FilterChip[] {
  return parsePick(state.shared.milestone).map((value) => ({
    label: `Milestone ${milestoneName(value)}`,
    clear: () =>
      clear(
        'milestone',
        parsePick(state.shared.milestone).filter((p) => p !== value),
      ),
  }));
}
