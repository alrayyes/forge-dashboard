// The files that still read a pull request's CI fields straight off the item
// (#8114). Every reader has moved onto web/src/lib/effective-ci.ts, so the list
// is empty and stays that way: it only shrinks. check-effective-ci.ts fails on
// a file listed here that no longer reads them.
export const NOT_YET_MOVED: { file: string; why: string }[] = [];
