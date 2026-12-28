import {
  dayKey,
  effectiveZone,
  formatterFor,
  tickingNow,
} from '../../time.svelte.js';

export type DueChip = { label: string; overdue: boolean };

// What a row says about an issue's due date, or null for none. `dueOn` is the
// forge's calendar date, so it is printed as it is; only "today", which decides
// overdue and whether the year shows, is read in the reader's zone.
export function dueChip(
  dueOn: string | null | undefined,
  now: number = tickingNow(),
  zone: string = effectiveZone(),
): DueChip | null {
  const date = new Date(`${dueOn}T00:00:00Z`);
  if (!dueOn || Number.isNaN(date.getTime())) return null;
  const today = dayKey(new Date(now), zone);
  const overdue = dueOn < today;
  const day = formatterFor('en-GB', 'UTC', {
    day: 'numeric',
    month: 'short',
    year: dueOn.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  }).format(date);
  return { label: `${overdue ? 'Overdue since' : 'Due'} ${day}`, overdue };
}
