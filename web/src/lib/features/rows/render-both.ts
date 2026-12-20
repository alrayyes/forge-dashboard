// Draws the pull request board, then the issue board. The issue board is
// read when asked, since it is made after the first callers. Moved out of
// startDashboard (#6994).
export function createRenderBoth(
  pulls: () => void,
  issues: () => void,
): () => void {
  return () => {
    pulls();
    issues();
  };
}
