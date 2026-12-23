import type { Schema } from './data/api';

type MilestoneList = Schema<'MilestoneList'>;

export type MilestonesRead =
  | {
      kind: 'ready';
      milestones: MilestoneList['milestones'];
      forges: MilestoneList['forges'];
      filling: boolean;
    }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

type Fetcher = (url: string) => Promise<Response>;

/**
 * Reads every milestone, open and closed, in one go: the page filters, sorts
 * and pages them itself. Never throws: a failure is a result.
 */
export async function readMilestones(
  fetcher: Fetcher = (url) => fetch(url),
): Promise<MilestonesRead> {
  try {
    const res = await fetcher('/api/v1/milestones?state=all');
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
    const body = (await res.json()) as MilestoneList;
    return {
      kind: 'ready',
      milestones: body.milestones,
      forges: body.forges,
      filling: body.filling,
    };
  } catch {
    return {
      kind: 'error',
      message: 'The milestones could not be read. Check the connection.',
    };
  }
}
