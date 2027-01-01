import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { setSegment } from '../../filter-wiring.js';
import { pickGroup, refsKey } from './offers.js';

// The Any/On/Off refs choice: on the pull request page it filters on
// `refs`, on the Issues page on `refBy`. `get` and `set` are what the
// segment's toggle wires to; both follow the page as it changes. Moved out
// of Dashboard.svelte's startDashboard (#6994).
export function createRefsSegment(deps: {
  sharedState: SharedFilterState;
  pulls: () => boolean;
}): { get: () => string | undefined; set: (value: string) => void } {
  const { sharedState, pulls } = deps;
  return {
    get: () => pickGroup(sharedState, pulls())[refsKey(pulls())],
    set: (value) =>
      setSegment(
        sharedState,
        pulls() ? 'pr' : 'issue',
        refsKey(pulls()),
        value,
      ),
  };
}
