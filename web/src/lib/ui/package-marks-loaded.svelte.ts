// The logos of every package type are one large script, and only a row with a
// package draws one, so the first pill fetches them (#8706). Kept here, so
// every later pill draws its logo at once.
type MarkOf = (type: string) => string | null;

let markOf = $state.raw<MarkOf>();
let loading: Promise<void> | undefined;

export function loadPackageMarks(): Promise<void> {
  loading ??= import('../package-marks.js')
    .then(({ packageMarkOf }) => {
      markOf = packageMarkOf;
    })
    .catch((error: unknown) => {
      // The next pill tries again. Rethrown for the chunk-reload guard.
      loading = undefined;
      throw error;
    });
  return loading;
}

/** The logo's path, null for a type with none, undefined while it's on the way. */
export function packageMark(type: string): string | null | undefined {
  return markOf?.(type);
}
