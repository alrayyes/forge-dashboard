/** A milestone's issues, pull requests not counted. Absent where the data
 * holds none, as on a pull request's milestone: the pill then draws no fill. */
export type MilestoneCounts = {
  openCount?: number;
  closedCount?: number | null;
};
