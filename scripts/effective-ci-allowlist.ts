// The files that still read a pull request's CI fields straight off the item
// (#8114). Each moves onto web/src/lib/effective-ci.ts in a later slice and
// then loses its line here: the list only shrinks. check-effective-ci.ts fails
// on a file listed here that no longer reads them, so a finished move can't
// leave its entry behind.
export const NOT_YET_MOVED: { file: string; why: string }[] = [
  {
    file: 'web/src/lib/features/pipeline/row-folds.ts',
    why: 'stamps the snapshot ci onto a fold (snapshotCi) that outrunBySnapshot reads',
  },
  {
    file: 'web/src/lib/data/row-matching.ts',
    why: 'quick filters read the snapshot only (isFailing, ciBucket, queuedOnly)',
  },
  {
    file: 'web/src/lib/hidden-list-rows.ts',
    why: 'the hidden list draws its own pill from the snapshot',
  },
  {
    file: 'web/src/lib/milestone-ci.ts',
    why: 'the milestone dialog draws its own pill from the snapshot',
  },
  {
    file: 'web/src/lib/features/rows/row-values.ts',
    why: 'the auto-merge wait reads the snapshot CI',
  },
  {
    file: 'web/src/lib/features/actions/rerun-cells.ts',
    why: 'the rerun cell reads the snapshot CI',
  },
  {
    file: 'web/src/lib/features/rows/row-chips.ts',
    why: 'merge facts and the checking line read the snapshot (merge button slice)',
  },
  {
    file: 'web/src/lib/row-state.ts',
    why: 'the row state sent to the status block reads the snapshot CI',
  },
  {
    file: 'web/src/lib/insights.ts',
    why: 'the Insights bars bucket by the snapshot CI',
  },
];
