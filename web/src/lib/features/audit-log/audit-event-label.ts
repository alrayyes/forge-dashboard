import type { components } from '../../data/api-schema';

// How the audit log names an event: one map from the API's subject to a label
// in words, a group and an icon, so the page never shows an internal code on
// its own. `ForgeCallSubject` is where the values come from.

type Subject = components['schemas']['ForgeCallSubject'];

export type AuditIconName =
  | 'merge'
  | 'pull-request'
  | 'behind'
  | 'play'
  | 'bot'
  | 'server'
  | 'user'
  | 'code'
  | 'tag';

export interface AuditSubject {
  label: string;
  group: string;
  icon: AuditIconName;
  // False for a value this build doesn't know: the raw value is the label.
  known: boolean;
}

const merging = { group: 'Merging', icon: 'merge' } as const;
const closing = { group: 'Close and reopen', icon: 'pull-request' } as const;
const branches = { group: 'Branch updates', icon: 'behind' } as const;
const runs = { group: 'Checks and runs', icon: 'play' } as const;
const bots = { group: 'Bot commands', icon: 'bot' } as const;
const refreshing = { group: 'Refresh and images', icon: 'server' } as const;

const subjects: Record<Subject, Omit<AuditSubject, 'known'>> = {
  merge: { label: 'Merged', ...merging },
  enqueue: { label: 'Queued to merge', ...merging },
  auto_merge: { label: 'Auto-merge turned on', ...merging },
  cancel_auto_merge: { label: 'Auto-merge turned off', ...merging },
  close: { label: 'Closed', ...closing },
  reopen: { label: 'Reopened', ...closing },
  close_milestone: { label: 'Milestone closed', ...closing },
  reopen_milestone: { label: 'Milestone reopened', ...closing },
  update_branch: { label: 'Branch updated', ...branches },
  retarget: { label: 'Base branch changed', ...branches },
  rerun_checks: { label: 'Checks re-run', ...runs },
  cancel_run: { label: 'Run cancelled', ...runs },
  approve_run: { label: 'Run approved', ...runs },
  sync_push_mirrors: { label: 'Push mirrors synced', ...runs },
  run_workflow: { label: 'Workflow run started', ...runs },
  rerun_branch_checks: { label: 'Branch checks re-run', ...runs },
  dependabot: { label: 'Dependabot command', ...bots },
  renovate_rebase: { label: 'Renovate rebase requested', ...bots },
  cancel_renovate_rebase: { label: 'Renovate rebase cancelled', ...bots },
  refresh: { label: 'Forge refreshed', ...refreshing },
  image: { label: 'Image fetched', ...refreshing },
  token_refresh: { label: 'Sign-in renewed', ...refreshing },
  list_checks: { label: 'Checks list read', ...runs },
};

// The subjects of other events that are internal codes a reader shouldn't have
// to decode. Undefined is "show it as stored".
const OTHER_SUBJECTS = new Map([
  ['page_auto_update', 'Keep a page up to date'],
]);
export const otherSubjectLabel = (subject: string) =>
  OTHER_SUBJECTS.get(subject);

const isKnown = (subject: string): subject is Subject =>
  Object.hasOwn(subjects, subject);

const DIALOG_TITLES: Record<string, string> = {
  merge: 'Merged pull request',
  close: 'Closed pull request',
  reopen: 'Reopened pull request',
};

/** The event dialog's heading: the label, with the item named where it's a pull request. */
export function auditDialogTitle(subject: string, label: string): string {
  return DIALOG_TITLES[subject] ?? label;
}

/** The label, group and icon for a forge call's subject. */
export function auditSubject(subject: string): AuditSubject {
  if (isKnown(subject)) return { ...subjects[subject], known: true };
  return {
    label: subject === '' ? 'Unknown event' : subject,
    group: 'Other',
    icon: 'tag',
    known: false,
  };
}

/** The subjects of one group, as the API spells them. */
export function subjectsInGroup(group: string): string[] {
  return Object.entries(subjects)
    .filter(([, s]) => s.group === group)
    .map(([subject]) => subject);
}

/** The groups in the order the Action filter lists them. */
export const auditGroups: string[] = [
  ...new Set(Object.values(subjects).map((s) => s.group)),
];
