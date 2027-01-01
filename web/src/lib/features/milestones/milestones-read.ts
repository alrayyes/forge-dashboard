import type { Schema } from '../../data/api';
import {
  type MilestoneFilters,
  type MilestoneSort,
  PAGE_SIZE,
} from './milestones-view';

type MilestoneList = Schema<'MilestoneList'>;

export type MilestoneQuery = {
  filters: MilestoneFilters;
  sort: MilestoneSort;
  page: number;
  /** The reader's calendar day, which Overdue and Next 14 days go by. */
  today: string;
};

export type MilestonesRead =
  | {
      kind: 'ready';
      milestones: MilestoneList['milestones'];
      forges: MilestoneList['forges'];
      filling: boolean;
      // The figures a paged answer carries: what matches, what there is with no
      // filter, the page given and what each choice would leave.
      total: number;
      all: number;
      page: number;
      counts: Schema<'MilestoneCounts'>;
    }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

type Fetcher = (url: string) => Promise<Response>;

/** The address of one page of the list, with only the filters that are set. */
export function milestonesPath({
  filters,
  sort,
  page,
  today,
}: MilestoneQuery): string {
  const query = new URLSearchParams();
  const set = (name: string, value: string, unset: string) => {
    if (value !== unset) query.set(name, value);
  };
  set('state', filters.state, 'all');
  set('due', filters.due, 'any');
  set('forge', filters.forge, '');
  set('q', filters.search.trim(), '');
  query.set('today', today);
  query.set('sort', sort);
  query.set('page', String(page));
  query.set('perPage', String(PAGE_SIZE));
  return `/api/v1/milestones?${query}`;
}

/**
 * Reads one page of the milestones the query matches: the server filters, sorts,
 * pages and counts them. Never throws: a failure is a result.
 */
export async function readMilestones(
  query: MilestoneQuery,
  fetcher: Fetcher = (url) => fetch(url),
): Promise<MilestonesRead> {
  try {
    const res = await fetcher(milestonesPath(query));
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) {
      let message = `The milestones could not be read (${res.status}).`;
      try {
        const body = (await res.json()) as Partial<Schema<'Error'>>;
        if (body.error) message = body.error;
      } catch {
        // Keep the status text.
      }
      return { kind: 'error', message };
    }
    const body = (await res.json()) as Required<MilestoneList>;
    return {
      kind: 'ready',
      milestones: body.milestones,
      forges: body.forges,
      filling: body.filling,
      total: body.total,
      all: body.all,
      page: body.page,
      counts: body.counts,
    };
  } catch {
    return {
      kind: 'error',
      message: 'The milestones could not be read. Check the connection.',
    };
  }
}
