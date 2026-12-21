// A failed branch's row names up to this many failed jobs; the rest are a count.
const MAX_JOB_CHIPS = 3;

export function failedJobChips(jobs: readonly string[]): {
  chips: string[];
  more: number;
} {
  return {
    chips: jobs.slice(0, MAX_JOB_CHIPS),
    more: Math.max(0, jobs.length - MAX_JOB_CHIPS),
  };
}
