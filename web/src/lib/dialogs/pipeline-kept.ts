// The checks the server kept of a pull request's last read, for a dialog to
// open on at once. No DOM here.
import type { Subject } from '../check-feed';
import type { Retyped } from '../data/api.js';
import type { Check } from '../data/pipeline-checks';

type Fetcher = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<Response>;

// How long the dialog waits on the kept copy before it reads live. The live
// read starts only once this call is over, so it must not hang.
const KEPT_TIMEOUT_MS = 3000;

// The kept list, or undefined where there is none to draw: a 404 (nothing good
// kept, or a forge that keeps none), any other failure, or a subject that is
// not a pull request, or one that doesn't answer in time. Never an error, since the check stream lists live only where no kept copy is good.
export async function readKeptChecks(
  subject: Subject,
  fetcher: Fetcher = (url, init) => fetch(url, init),
  timeoutMs = KEPT_TIMEOUT_MS,
): Promise<Check[] | undefined> {
  if (subject.kind !== 'pull_request' || subject.number === undefined) return;
  const query = new URLSearchParams({
    forge: subject.forge,
    fullName: subject.fullName,
    number: String(subject.number),
    cached: 'true',
  });
  try {
    const response = await fetcher(`/api/v1/pull-requests/checks?${query}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return;
    const body = (await response.json()) as Retyped<
      'PullRequestChecks',
      { checks?: Check[] | null }
    >;

    return body.checks ?? [];
  } catch {
    return;
  }
}
