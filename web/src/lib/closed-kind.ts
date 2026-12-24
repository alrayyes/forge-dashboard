import { backlogHint } from './backlog.js';
import {
  closeHint,
  mergeHint,
  type TimeToClose,
  timeToClose,
  timeToMerge,
} from './time-to-close.js';

// What differs between the issue cards and the pull request cards on Insights:
// the Backlog and time cards are each one component, drawn from one of these
// (#8504). Ids stay apart so a test or a link can name either.

export type ClosedKind = 'issues' | 'pulls';

export const BACKLOG_KINDS = {
  issues: {
    id: 'backlog',
    plural: 'issues',
    lineTitle: 'Open issues',
    caption: 'Issues open, opened and closed per day',
    hint: backlogHint,
  },
  pulls: {
    id: 'pr-backlog',
    plural: 'pull requests',
    lineTitle: 'Open pull requests',
    caption: 'Pull requests open, opened and closed per day',
    hint: (days: number) =>
      `Open pull requests over the last ${days} days, with what opened and closed each day. Closed includes merged.`,
  },
} as const;

export const TIME_KINDS = {
  issues: {
    id: 'time-to-close',
    title: 'Time to close',
    plural: 'issues',
    ended: 'closed',
    Ended: 'Closed',
    caption: 'Closed issue counts by time to close',
    measure: timeToClose,
    hint: (result: TimeToClose, days: number) =>
      closeHint(days, result.reasonUnknown),
  },
  pulls: {
    id: 'time-to-merge',
    title: 'Time to merge',
    plural: 'pull requests',
    ended: 'merged',
    Ended: 'Merged',
    caption: 'Merged pull request counts by time to merge',
    measure: timeToMerge,
    hint: (_: TimeToClose, days: number) => mergeHint(days),
  },
} as const;
