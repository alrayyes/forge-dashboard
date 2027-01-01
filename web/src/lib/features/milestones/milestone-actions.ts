import { NETWORK_FAILURE, readActionFailure } from '../../action-error';
import type { Schema } from '../../data/api';
import { goToSignIn } from '../../data/sign-in';
import type { ListedMilestone } from './milestones-view';

// Closing and reopening a milestone (#9042): the request, and what the page
// says before and after it.

export type MilestoneAction = 'close' | 'reopen';

export function closeQuestion(open: number): string {
  if (open === 0) return 'No issues are still open.';
  return open === 1
    ? "1 issue is still open. Closing doesn't close it."
    : `${open} issues are still open. Closing doesn't close them.`;
}

export const doneSentence = (m: ListedMilestone, action: MilestoneAction) =>
  `${action === 'close' ? 'Closed' : 'Reopened'} “${m.title}” in ${m.repo}.`;

export const refusedSentence = (
  m: ListedMilestone,
  action: MilestoneAction,
  why: string,
) => `Couldn't ${action} “${m.title}” in ${m.repo}: ${why}`;

/** Asks the forge. Throws with a sentence to show when it refuses. */
export async function sendMilestoneAction(
  m: ListedMilestone,
  action: MilestoneAction,
): Promise<void> {
  const body: Schema<'MilestoneActionRequest'> = {
    forge: m.forge,
    fullName: m.repo,
    number: m.number,
  };
  let res: Response;
  try {
    res = await fetch(`/api/v1/milestones/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(NETWORK_FAILURE);
  }
  if (res.status === 401) goToSignIn();
  if (!res.ok) throw await readActionFailure(res);
}
