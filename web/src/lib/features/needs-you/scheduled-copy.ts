// What "Copy error details" copies for a failed scheduled run, and the line it
// says (#8855): the run's facts, then the output of its failed jobs, read when
// the button is pressed.

import type { Query, Unchecked } from '#lib/data/api.js';
import type { FailedScheduledRun } from '#lib/main-branches-scheduled.js';
import {
  COPY_LOG_TIMEOUT_MS,
  type CopyOutcome,
  failedRead,
  loadRunLog,
  logUrl,
  notePlaces,
  type Prepared,
} from '#lib/run-log.js';

// Reading more would take long and make a paste nobody reads.
const MOST_JOBS = 5;
// Logs read at a time.
const AT_ONCE = 2;

const SIGNED_OUT = 'Your session ended. Sign in again.';

export type ScheduledRunRef = Pick<
  FailedScheduledRun,
  'forge' | 'fullName' | 'workflow' | 'url' | 'commit' | 'at'
>;

export type ScheduledDetails = {
  prepared: Prepared;
  // Why there is no output at all, when no job's could be read.
  factsOnly: string;
  // Jobs read, why each unreadable one wasn't, and how many weren't read.
  read: number;
  missed: string[];
  leftOut: number;
};

type Job = {
  jobId: number;
  name: string;
  completedAt?: string;
  attempt?: number;
};

function readJob(value: unknown): Job[] {
  const job = (value ?? {}) as Unchecked<'FailedJob'>;
  if (typeof job.jobId !== 'number' || typeof job.name !== 'string') return [];

  return [
    {
      jobId: job.jobId,
      name: job.name,
      completedAt:
        typeof job.completedAt === 'string' ? job.completedAt : undefined,
      attempt: typeof job.attempt === 'number' ? job.attempt : undefined,
    },
  ];
}

type JobList =
  | { ok: true; jobs: Job[]; reason: string }
  | { ok: false; why: string; signedOut: boolean };

async function loadJobs(
  run: ScheduledRunRef,
  forgeName: string,
  fetchImpl: typeof fetch,
): Promise<JobList> {
  const query = new URLSearchParams({
    forge: run.forge,
    fullName: run.fullName,
    workflow: run.workflow,
  } satisfies Query<'/api/v1/checks/scheduled-run'>);
  const failed = (why: string): JobList => ({
    ok: false,
    why,
    signedOut: false,
  });
  try {
    const res = await fetchImpl(`/api/v1/checks/scheduled-run?${query}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(COPY_LOG_TIMEOUT_MS),
    });
    if (res.status === 401) {
      return { ok: false, why: SIGNED_OUT, signedOut: true };
    }
    if (!res.ok) {
      return failed(
        failedRead(
          res.status,
          forgeName,
          'This run is no longer listed as failed.',
        ).message,
      );
    }
    const body: Unchecked<'ScheduledRunFailedJobs'> = await res.json();

    return {
      ok: true,
      jobs: Array.isArray(body.jobs) ? body.jobs.flatMap(readJob) : [],
      reason: typeof body.reason === 'string' ? body.reason : '',
    };
  } catch {
    return failed(`Couldn't load the output: ${forgeName} didn't answer.`);
  }
}

function facts(run: ScheduledRunRef, forgeName: string): string {
  return [
    `Scheduled run of ${run.workflow} failed.`,
    `Forge: ${forgeName}`,
    `Repository: ${run.fullName}`,
    `Workflow: ${run.workflow}`,
    run.url && `Run: ${run.url}`,
    run.commit && `Commit: ${run.commit}`,
    run.at && `Finished: ${run.at}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const leftOutSentence = (n: number) =>
  n === 1
    ? '1 more failed job was left out.'
    : `${n} more failed jobs were left out.`;

export async function scheduledDetails(
  run: ScheduledRunRef,
  forgeName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ScheduledDetails> {
  const nothing: ScheduledDetails = {
    prepared: { text: '', kind: 'whole', why: SIGNED_OUT },
    factsOnly: '',
    read: 0,
    missed: [],
    leftOut: 0,
  };
  const header = facts(run, forgeName);
  const list = await loadJobs(run, forgeName, fetchImpl);
  if (!list.ok && list.signedOut) return nothing;
  const jobs = list.ok ? list.jobs : [];
  if (jobs.length === 0) {
    const why = list.ok
      ? list.reason || 'This run has no failed job to read.'
      : list.why;

    return {
      ...nothing,
      prepared: {
        text: `${header}\nOutput not included: ${why}`,
        kind: 'whole',
        why: '',
      },
      factsOnly: why,
    };
  }

  const taken = jobs.slice(0, MOST_JOBS);
  const results: Awaited<ReturnType<typeof loadRunLog>>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < taken.length) {
      const i = next++;
      const job = taken[i];
      const url = logUrl(run, job.jobId, {
        jobAttempt: job.attempt,
        completedAt: job.completedAt,
      });
      results[i] = url
        ? await loadRunLog(url, forgeName, fetchImpl, COPY_LOG_TIMEOUT_MS)
        : { ok: false, kind: 'other', message: 'The run names no repository.' };
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (results.some((r) => !r.ok && r.signedOut)) return nothing;

  let cut = false;
  const missed: string[] = [];
  const blocks = results.map((got, i) => {
    const name = `Job: ${taken[i].name}`;
    if (!got.ok) {
      missed.push(got.message);

      return `${name}\nOutput not included: ${got.message}`;
    }
    cut ||= got.truncated;
    const note = got.truncated ? `${notePlaces()}\n` : '';

    return `${name}\n${note}${got.text || 'The job wrote no output.'}`;
  });
  const leftOut = jobs.length - taken.length;
  if (leftOut > 0) blocks.push(leftOutSentence(leftOut));

  return {
    prepared: {
      text: [header, ...blocks].join('\n\n'),
      kind: cut ? 'cut' : 'whole',
      why: '',
    },
    factsOnly: '',
    read: taken.length,
    missed,
    leftOut,
  };
}

// One reason when every job that couldn't be read gives the same one. Differing
// ones are never shown as one: each job's entry in the copy carries its own.
function oneReason(reasons: string[]): string {
  return new Set(reasons).size === 1
    ? reasons[0]
    : "Each job's entry says why.";
}

// What the copy is missing, in sentences, the worst first.
function missing(details: ScheduledDetails): string[] {
  const { factsOnly, read, missed, leftOut, prepared } = details;
  const said: string[] = [];
  if (factsOnly) return [factsOnly];
  if (missed.length > 0 && missed.length === read) {
    said.push(oneReason(missed));
  } else if (missed.length > 0) {
    const lead = `Output of ${missed.length} of ${read} jobs wasn't included`;
    said.push(
      new Set(missed).size === 1
        ? `${lead}: ${missed[0]}`
        : `${lead}. ${oneReason(missed)}`,
    );
  }
  if (leftOut > 0) said.push(leftOutSentence(leftOut));
  if (prepared.kind === 'cut') {
    said.push(
      'Some output is cut to its last 256 KB, which is all the dashboard keeps.',
    );
  }

  return said;
}

export function scheduledCopyStatus(
  outcome: CopyOutcome,
  details: ScheduledDetails,
  forgeName: string,
  keyboard: boolean,
): string {
  if (outcome === 'nothing')
    return `Nothing was copied. ${details.prepared.why}`;
  const rest = missing(details);
  if (outcome === 'selected') {
    const press = keyboard
      ? 'press Ctrl+C (Cmd+C on a Mac) to copy them'
      : 'touch and hold them, then choose Copy';

    return [
      `Couldn't copy automatically. The details are selected below: ${press}.`,
      ...rest,
    ].join(' ');
  }
  const none =
    details.factsOnly ||
    (details.read > 0 && details.missed.length === details.read);
  if (none) {
    return ["Copied the run's details without its output.", ...rest].join(' ');
  }
  if (rest.length === 0) return 'Copied';
  if (details.prepared.kind === 'cut' && rest.length === 1) {
    return `Copied the last 256 KB of the output, which is all the dashboard keeps. Open the run on ${forgeName} for the rest.`;
  }

  return ['Copied.', ...rest].join(' ');
}
