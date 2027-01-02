// The Deployments tab opened from one branch row (#9068). The page imports this
// on the press, so the tab's filter logic stays out of the first load.
import {
  DEFAULT_DEPLOYMENT_FILTER,
  deploymentFilterFrom,
  deploymentFilterTo,
  repoKey,
} from '../features/deployments/index.js';

/** The saved filter narrowed to one repository. Every other pick is dropped, or
 * one could leave the failed environment out. The sort stays, except Most
 * behind, which leaves rows out too. */
export function narrowedDeployments(
  saved: Record<string, unknown>,
  row: { forge: string; fullName: string },
): Record<string, string> {
  const { sort } = deploymentFilterFrom(saved);
  return deploymentFilterTo({
    ...DEFAULT_DEPLOYMENT_FILTER,
    repo: repoKey(row),
    sort: sort === 'behind' ? 'status' : sort,
  });
}
