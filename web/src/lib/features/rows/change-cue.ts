// The cue for a live update (#7896): which rows and which pills a change
// that landed in place should mark. It reads the per-field change set of
// diffItems (#7895), never the row's text, so a ticking relative time never
// flashes.

import type { Schema } from '#lib/data/api.js';
import { cues, DURATION } from '#lib/ui/motion.js';

export type PillKind = 'ci' | 'milestone' | 'labels';

// The fields a CI change moves on its own: the counts and state it is made
// of, and what the server derives from them (what the row may do, what it
// says in its status block, which quick filters list it).
type PullField = keyof Schema<'PullRequest'>;

const CI_FIELDS = new Set<string>([
  'ci',
  'checks',
  'queuedOnly',
  'rechecking',
  'checksIncomplete',
  'pendingChecks',
  'runAwaitingApproval',
  'awaitingWorkflowApproval',
  'readyToMerge',
  'failingCi',
  'greenBehindBase',
  'navBehind',
  'navConflict',
  'status',
  'allowedActions',
  // What the forge says about merging moves with its checks: blocked until
  // they pass, mergeable after.
  'mergeStatus',
  'queued',
  'autoMerge',
  'autoMergeAllowed',
  'autoMergeHeldBy',
] satisfies PullField[]);

// The fields whose own change is a pill the reader can look at.
const PILL_OF: Record<string, PillKind> = {
  ci: 'ci',
  checks: 'ci',
  milestone: 'milestone',
  labels: 'labels',
  // A milestone and labels are on both kinds of row, so a rename in either
  // fails here.
} satisfies Partial<
  Record<PullField & (keyof Schema<'Issue'> | 'ci' | 'checks'), PillKind>
>;

export function cueFor(fields: string[]): { row: boolean; pills: PillKind[] } {
  const pills = [
    ...new Set(fields.flatMap((f) => (PILL_OF[f] ? [PILL_OF[f]] : []))),
  ];
  // CI changes often, so a row whose only change is its CI pill leaves the
  // row alone (owner direction, 2026-12-18).
  // A derived field alone (status, say) is not a CI change: something else
  // moved it.
  const ciOnly = pills.includes('ci') && fields.every((f) => CI_FIELDS.has(f));
  return { row: fields.length > 0 && !ciOnly, pills };
}

export function addedLabels(
  before: { name: string }[] | undefined,
  after: { name: string }[] | undefined,
): string[] {
  const had = new Set((before ?? []).map((l) => l.name));
  return (after ?? []).map((l) => l.name).filter((name) => !had.has(name));
}

export interface RowChange {
  key: string;
  fields: string[];
  // The labels the row did not have: only their chips ring.
  labelsAdded: string[];
}

const ROW_MARK = 'data-cue-row';
const PILL_MARK = 'data-cue-pill';

function pillsOf(
  row: HTMLElement,
  kind: PillKind,
  labelsAdded: string[],
): HTMLElement[] {
  const all = (selector: string) =>
    Array.from(row.querySelectorAll<HTMLElement>(selector));
  switch (kind) {
    case 'ci':
      // The capsule is the drawn pill; the button around it is wider and
      // square, so a ring on it would not hug the pill.
      return all('.ci-pill').map(
        (pill) => pill.querySelector<HTMLElement>('.ci-track') ?? pill,
      );
    case 'milestone':
      return all('.milestone-pill');
    case 'labels': {
      const chips = all('.label-chip').filter((chip) =>
        labelsAdded.includes(chip.dataset.label ?? ''),
      );
      // A new label past the two the row shows is behind the "+N".
      return chips.length ? chips : all('.label-more');
    }
  }
}

function rowFor(root: ParentNode, key: string): HTMLElement | null {
  const quoted = CSS.escape(key);
  return root.querySelector<HTMLElement>(
    `.row[data-pr-key="${quoted}"], .row[data-issue-key="${quoted}"]`,
  );
}

// Marks the rows and pills that just changed. A row that isn't on screen
// (another page, filtered out) has nothing to mark.
export function markChanges(
  root: ParentNode,
  changes: RowChange[],
  play: (el: HTMLElement, mark: string, ms: number) => void = cues.play,
) {
  for (const change of changes) {
    const row = rowFor(root, change.key);
    if (!row) continue;
    const cue = cueFor(change.fields);
    if (cue.row) play(row, ROW_MARK, DURATION.rowCue);
    for (const kind of cue.pills)
      for (const pill of pillsOf(row, kind, change.labelsAdded))
        play(pill, PILL_MARK, DURATION.pillCue);
  }
}

interface Landed {
  labels?: { name: string }[];
  autoUpdate?: { source?: string };
}

// A page-wide switch sets every row's automatic update at once, and the switch
// already says so: that alone marks no row (#8611).
function cuedFields(fields: string[], before: Landed, after: Landed): string[] {
  const pageWide = [before, after].some((r) => r.autoUpdate?.source === 'page');
  return pageWide
    ? fields.filter((f) => f !== ('autoUpdate' satisfies PullField))
    : fields;
}

// What the page hands over when changes land: the rows' before and after, from
// which the labels the row gained and who set its automatic update are read.
export function markLanded(
  changes: {
    key: string;
    fields: string[];
    before: Landed;
    after: Landed;
  }[],
  root: ParentNode = document,
) {
  markChanges(
    root,
    changes.map((c) => ({
      key: c.key,
      fields: cuedFields(c.fields, c.before, c.after),
      labelsAdded: addedLabels(c.before.labels, c.after.labels),
    })),
  );
}
