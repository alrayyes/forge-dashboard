// The jobs of one Actions run for the pipeline checks dialog, when they are no
// part of the dashboard stream: read for the dialog, and read again while it is
// open.

import type { ChecksSource, SourceMessage } from '#lib/check-feed.js';
import type { Schema } from '#lib/data/api.js';
import { pollWhileVisible } from '#lib/data/poll-while-visible.js';
import type { SourceTarget } from '#lib/dialogs/index.js';
import { send } from '#lib/run-workflow.js';

export const NO_JOBS = 'No jobs were found for this run.';
const UNREADABLE = "The server's answer couldn't be read.";

type JobList = { checks: Schema<'Check'>[]; reason?: string };
// Why a run has no jobs is the same for every run, so the source says it.
type Heading = Omit<NonNullable<SourceMessage['heading']>, 'emptyText'>;

const refusalOf = (body: { error?: unknown } | null) =>
  typeof body?.error === 'string' && body.error
    ? body.error
    : "The server didn't say why.";

const isJobList = (body: unknown): boolean =>
  Array.isArray((body as JobList | null)?.checks);

/** What the dialog shows of one run, and where its jobs are read from. */
export type RunTarget = Omit<SourceTarget, 'source' | 'emptyText'> & {
  url: string;
  headingOf: (body: JobList) => Heading;
};

/** The dialog's target for a run another tab names. */
export const runTarget = ({
  url,
  headingOf,
  ...target
}: RunTarget): SourceTarget => ({
  ...target,
  emptyText: NO_JOBS,
  source: runChecksSource(url, headingOf),
});

/** A source reading url, its heading made from each answer. */
export function runChecksSource<Body extends JobList>(
  url: string,
  headingOf: (body: Body) => Heading,
): ChecksSource {
  async function readJobs(): Promise<SourceMessage> {
    try {
      const res = await send(url, { headers: { Accept: 'application/json' } });
      const body = await res.json().catch(() => null);
      if (!res.ok) return { error: refusalOf(body) };
      if (!isJobList(body)) return { error: UNREADABLE };
      const jobs = body as Body;
      return {
        checks: jobs.checks,
        heading: { ...headingOf(jobs), emptyText: jobs.reason ?? NO_JOBS },
      };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  let listener: ((message: SourceMessage) => void) | null = null;
  // Only the newest read is delivered, so a slow one can't undo a later one.
  let newest = 0;
  async function read(): Promise<boolean> {
    const mine = ++newest;
    const message = await readJobs();
    if (mine !== newest) return true;
    listener?.(message);
    return !('error' in message);
  }
  return {
    watch(next) {
      listener = next;
      void read();
      const stop = pollWhileVisible(() => void read());
      return () => {
        stop();
        listener = null;
      };
    },
    refresh: read,
  };
}
