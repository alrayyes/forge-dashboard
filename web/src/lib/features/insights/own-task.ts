// Runs `run` in a task of its own, so it doesn't lengthen the one that is
// drawing the page (#8702). The result calls it off.
export function inOwnTask(run: () => void): () => void {
  const timer = setTimeout(run);
  return () => clearTimeout(timer);
}
