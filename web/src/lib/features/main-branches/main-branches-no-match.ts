// What the Branches page says when its filters leave no branch, and what each
// filter that is set offers to undo (#6126).

import { AGE_RANGES } from '../../data/age-ranges.js';
import type { EmptyCause } from '../../data/empty-view.js';
import { forgeLabelOf } from '../../data/forges.js';
import { parsePick, repoName } from '../../label-filter.js';
import type { MainBranchFilter, StatusPill } from '../../main-branches.js';

const STATUS: Record<
  Exclude<StatusPill, 'all'>,
  { label: string; nothing: string }
> = {
  failed: { label: 'Failing', nothing: 'Nothing is failing' },
  passed: { label: 'Passing', nothing: 'Nothing is passing' },
  running: { label: 'Running', nothing: 'Nothing is running' },
  queued: { label: 'Queued', nothing: 'Nothing is queued' },
  cancelled: { label: 'Cancelled', nothing: 'Nothing is cancelled' },
  awaiting_approval: {
    label: 'Waiting for approval',
    nothing: 'Nothing is waiting for approval',
  },
  unknown: { label: 'Unknown', nothing: 'Nothing is unknown' },
  none: { label: 'No pipeline', nothing: 'Nothing is without a pipeline' },
};

const ADVISORIES: Record<
  Exclude<MainBranchFilter['advisories'], 'all'>,
  { label: string; nothing: string }
> = {
  leaked: { label: 'Leaked secret', nothing: 'Nothing has a leaked secret' },
  has: { label: 'Has alerts', nothing: 'Nothing has alerts' },
  none: { label: 'No alerts', nothing: 'Nothing is without alerts' },
  unknown: { label: 'Unknown alerts', nothing: 'Nothing has unknown alerts' },
};

export type BranchClears = {
  needs: () => void;
  status: () => void;
  forge: () => void;
  advisories: () => void;
  release: () => void;
  package: () => void;
  query: () => void;
  author: () => void;
  committed: () => void;
  polling: () => void;
};

const packageCause = (
  pick: string,
  clear: () => void,
  focus: (() => HTMLElement | null) | undefined,
) => ({
  label: pick === 'none' ? 'No package' : `Package ${pick}`,
  nothing:
    pick === 'none'
      ? 'Nothing is without a package'
      : `Nothing published a ${pick} package`,
  reset: 'Show any package',
  clear,
  focus,
});

// Every filter that is set, in the bar's order. `focus` names the control a
// reset leaves focus on, the group's All pill, when the page has one.
export function branchCauses(
  filter: MainBranchFilter,
  onlyPolling: boolean,
  clear: BranchClears,
  focus: Partial<
    Record<
      'needs' | 'status' | 'forge' | 'advisories' | 'release' | 'package',
      () => HTMLElement | null
    >
  > = {},
): EmptyCause[] {
  const causes: EmptyCause[] = [];
  if (filter.needs === 'you')
    causes.push({
      label: 'Needs you',
      nothing: 'Nothing needs you',
      reset: 'Clear Needs you',
      clear: clear.needs,
      focus: focus.needs,
    });
  if (filter.status !== 'all') {
    const s = STATUS[filter.status];
    causes.push({
      label: `Status ${s.label}`,
      nothing: s.nothing,
      reset: 'Show all statuses',
      clear: clear.status,
      focus: focus.status,
    });
  }
  if (filter.forge !== 'all') {
    const name = forgeLabelOf(filter.forge);
    causes.push({
      label: `Forge ${name}`,
      nothing: `Nothing is on ${name}`,
      reset: 'Show all forges',
      clear: clear.forge,
      focus: focus.forge,
    });
  }
  if (filter.advisories !== 'all') {
    const a = ADVISORIES[filter.advisories];
    causes.push({
      label: a.label,
      nothing: a.nothing,
      reset: 'Show any alerts',
      clear: clear.advisories,
      focus: focus.advisories,
    });
  }
  if (filter.release !== 'all') {
    const failed = filter.release === 'failed';
    causes.push({
      label: failed ? 'Failed deployment' : 'Unreleased work',
      nothing: failed
        ? 'Nothing has a failed deployment'
        : 'Nothing has unreleased work',
      reset: 'Show any release state',
      clear: clear.release,
      focus: focus.release,
    });
  }
  if (filter.package !== 'all')
    causes.push(packageCause(filter.package, clear.package, focus.package));
  if (filter.author !== '')
    causes.push({
      label: `Author ${parsePick(filter.author).map(repoName).join(', ')}`,
      reset: 'Show all authors',
      clear: clear.author,
    });
  if (filter.committed !== '') {
    const range = AGE_RANGES.find((r) => r.value === filter.committed);
    causes.push({
      label: `Committed ${range?.label}`,
      reset: 'Show any commit date',
      clear: clear.committed,
    });
  }
  if (filter.query !== '')
    causes.push({
      label: `Search "${filter.query}"`,
      reset: 'Clear search',
      clear: clear.query,
    });
  if (onlyPolling)
    causes.push({
      label: 'Only repos on a schedule',
      reset: 'Show all repos',
      clear: clear.polling,
    });
  return causes;
}
