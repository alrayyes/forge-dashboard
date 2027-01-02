// What the board does when a read of the dashboard fails, out of the dashboard
// page (#6994). The page lends the first-refresh flag, the status check, the
// Updating banner and the error banner; each is read when a read fails.

import { dashboardReadFailureMessage } from '../../data/dashboard-read-error.js';

export function createReadFailed(page: {
  // Ends the "first refresh" skeleton, which would never end without an answer.
  settleFirstRefresh: () => void;
  // Asks the status endpoint what the service is doing.
  checkServiceStatus: () => void | Promise<unknown>;
  updating: () => {
    readFailed: (
      err: Error,
      timedOut: boolean,
      retry: () => void,
    ) => { restart: boolean; gaveUp: boolean };
  };
  showError: (message: string, retry: () => void) => void;
}) {
  return (err: Error, timedOut: boolean, retry: () => void) => {
    // No answer means no flag: show the real state, not a skeleton that
    // would never end.
    page.settleFirstRefresh();
    // No answer, or a gateway's, is what a restart looks like: say it is
    // updating, not that the backend could not be reached. Any other
    // answer is a real error.
    const step = page.updating().readFailed(err, timedOut, retry);
    void page.checkServiceStatus();
    if (step.restart && !step.gaveUp) return;
    page.showError(dashboardReadFailureMessage(err, timedOut), retry);
  };
}
