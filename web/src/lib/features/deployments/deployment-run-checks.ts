// What the pipeline checks dialog needs to show the run behind a deployment.
// The run is the one that deployed, not the branch head's, so its jobs are read
// for the dialog.

import type { Schema } from '#lib/data/api.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import { httpHref } from '#lib/main-branches.js';
import type { RunTarget } from '#lib/run-checks-source.js';
import { formatTime } from '#lib/time.svelte.js';
import { type DeploymentRow, pillOf } from './deployments.js';

function subtitleOf(row: DeploymentRow): string {
  const { at, fullSha } = row.deployment;
  return [
    row.fullName,
    row.environment,
    at ? formatTime(at) : '',
    fullSha.slice(0, 7),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The dialog's target for the run that made a row's deployment. latest is the
 * row as it is now, so the pill in the header agrees with the one in the list.
 */
export function deploymentRunTarget({
  row,
  runId,
  latest,
}: {
  row: DeploymentRow;
  runId: number;
  latest: () => DeploymentRow;
}): RunTarget {
  const { forge, fullName, environment } = row;
  const query = new URLSearchParams({ forge, fullName, runId: String(runId) });
  const subtitle = subtitleOf(row);
  const runUrl = httpHref(row.deployment.runUrl ?? '') ?? undefined;
  return {
    subtitle,
    url: `/api/v1/checks/deployment-run/checks?${query}`,
    headingOf: (body) => {
      const { run } = body as Schema<'DeploymentRunChecks'>;
      return {
        runId,
        subtitle,
        pill: pillOf(latest().state),
        runUrl: httpHref(run.url) ?? runUrl,
      };
    },
    repo: { forge, fullName },
    errorText: `Couldn't load the jobs of the ${environment} deployment of ${fullName}`,
    runUrl,
    forgeName: forgeLabelOf(forge),
  };
}
