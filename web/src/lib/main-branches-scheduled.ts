// Failed scheduled runs as the Needs you card lists them (#8760). A row's
// status can miss one, so the server keeps them apart from it and drops each
// when a later run of its workflow passes.

import { httpHref, type MainBranch } from './main-branches';

export type FailedScheduledRun = {
  forge: string;
  fullName: string;
  workflow: string;
  at: string | null;
  url: string | null;
  commit: string;
  rerun?: { runId: number; available: boolean; reason?: string } | null;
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
      at: r.finishedAt,
      url: httpHref(r.url),
      commit: r.commit,
      rerun: r.rerun,
      hideId: r.hideId,
      hidden: r.hidden,
      hiddenUntil: r.hiddenUntil,
    })),
  );
}
