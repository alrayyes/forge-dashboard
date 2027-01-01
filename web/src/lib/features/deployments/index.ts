// The Deployments tab of the Branches page.

export { default as DeploymentHistoryDialog } from './DeploymentHistoryDialog.svelte';
// A loader, not a re-export: the tab's code stays out of the page's first load.
export const loadDeploymentsPanel = async () =>
  (await import('./DeploymentsPanel.svelte')).default;
export {
  DEFAULT_DEPLOYMENT_FILTER,
  type DeploymentBranch,
  type DeployState,
  deploymentFilterFrom,
  deploymentFilterTo,
  repoKey,
} from './deployments.js';
