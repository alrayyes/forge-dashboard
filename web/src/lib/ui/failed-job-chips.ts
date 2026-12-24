// A failed branch's row names up to this many failed jobs; the rest are a count.
const MAX_JOB_CHIPS = 3;

// A job a search matched always shows, and the first others while there is room,
// all in their own order, as a row's linked numbers do (pill-model.ts).
export function failedJobChips(
  jobs: readonly string[],
  matches: (job: string) => boolean = () => false,
): {
  chips: string[];
  more: number;
} {
  let spare = MAX_JOB_CHIPS - jobs.filter(matches).length;
  const chips = jobs.filter((job) => matches(job) || spare-- > 0);
  return { chips, more: jobs.length - chips.length };
}
