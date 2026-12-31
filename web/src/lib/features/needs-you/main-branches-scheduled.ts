// Failed and missed scheduled runs, and schedules GitHub turned off, as the
// Needs you card lists them (#8760, #9057, #9058). A row's status can miss one,
// so the server keeps them apart from it and drops each when a later run of its
// workflow passes or starts, or the workflow is turned on.

import type { HandRun } from '#lib/hand-run-pass.js';
import { httpHref, type MainBranch } from '#lib/main-branches.js';

export type FailedScheduledRun = {
  forge: string;
  fullName: string;
  workflow: string;
  name: string;
  at: string | null;
  url: string | null;
  commit: string;
  rerun?: { runId: number; available: boolean; reason?: string } | null;
  // The run by hand on the default branch made since it failed, if any.
  lastRunByHand?: HandRun | null;
  hideId: string;
  hidden?: boolean;
  hiddenUntil?: string | null;
};

export function failedScheduledRuns(
  branches: MainBranch[],
): FailedScheduledRun[] {
  return branches.flatMap((b) =>
    (b.scheduledFailures ?? []).map((r) => ({
      forge: b.forge,
      fullName: b.fullName,
      workflow: r.workflow,
      name: r.name,
      at: r.finishedAt,
      url: httpHref(r.url),
      commit: r.commit,
      rerun: r.rerun,
      lastRunByHand: r.lastRunByHand,
      hideId: r.hideId,
      hidden: r.hidden,
      hiddenUntil: r.hiddenUntil,
    })),
  );
}

type Missed = NonNullable<MainBranch['missedSchedules']>[number];

export type MissedRun = {
  forge: MainBranch['forge'];
  fullName: string;
  // The default branch, which a run by hand starts on.
  branch: string;
  workflow: string;
  name: string;
  state: Missed['state'];
  firstDueAt: string;
  dueCount: number;
  url: string | null;
  // The newest scheduled run that did start: no time means there never was
  // one, and a run can have a time and no link.
  lastRunAt: string | null;
  lastRunUrl: string | null;
  runByHand: Missed['runByHand'];
  // The run by hand since the miss, which a new start is told from.
  lastRunByHand: Missed['lastRunByHand'];
  hideId: string;
  hidden?: boolean;
  hiddenUntil?: string | null;
};

export function missedScheduledRuns(branches: MainBranch[]): MissedRun[] {
  return branches.flatMap((b) =>
    (b.missedSchedules ?? []).map((r) => ({
      forge: b.forge,
      fullName: b.fullName,
      branch: b.branch,
      workflow: r.workflow,
      name: r.name,
      state: r.state,
      firstDueAt: r.firstDueAt,
      dueCount: r.dueCount,
      url: httpHref(r.url),
      lastRunAt: r.lastRunAt,
      lastRunUrl: r.lastRunUrl ? httpHref(r.lastRunUrl) : null,
      runByHand: r.runByHand,
      lastRunByHand: r.lastRunByHand,
      hideId: r.hideId,
      hidden: r.hidden,
      hiddenUntil: r.hiddenUntil,
    })),
  );
}

export type InactiveSchedule = {
  forge: MainBranch['forge'];
  fullName: string;
  workflow: string;
  name: string;
  url: string | null;
  hideId: string;
  hidden?: boolean;
  hiddenUntil?: string | null;
};

export function inactiveSchedules(branches: MainBranch[]): InactiveSchedule[] {
  return branches.flatMap((b) =>
    (b.inactiveSchedules ?? []).map((w) => ({
      forge: b.forge,
      fullName: b.fullName,
      workflow: w.workflow,
      name: w.name,
      url: httpHref(w.url),
      hideId: w.hideId,
      hidden: w.hidden,
      hiddenUntil: w.hiddenUntil,
    })),
  );
}
