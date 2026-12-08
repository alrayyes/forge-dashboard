import type { CiFilterStatus } from '#lib/FilterPill.svelte';
import { forgeIds } from '#lib/forges.js';
import * as Filters from './pill-groups.js';

// The Forge group's pills: every forge the server reports, with its label
// (#3978). State, so a forge a read adds draws its pill; the script's own
// pill wiring is told through pillsDrawn once the markup has caught up.
export const forgePillList = () =>
  forgeIds().map((id) => ({ id, label: Filters.pillLabel(id) }));

// The CI group's pills, each as the status whose glyph and tone it wears
// (#4246). The overview has a Cancelled pill (#4331) but no unknown or
// approval ones.
export const CI_PILL_STATUS: Record<
  (typeof Filters.PILL_GROUPS.ci)[number],
  CiFilterStatus
> = {
  failing: 'failed',
  running: 'running',
  passing: 'passed',
  cancelled: 'cancelled',
  'no-checks': 'none',
};
