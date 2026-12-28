// Asks the server whether a failing row has a job a rerun can restart. A
// failure to look is `unknown`, which Rerun failed checks still sends (#3236);
// a rate limit is said apart, so no more checks go to that forge.

import type { Query } from '../../data/api';
import type { paths } from '../../data/api-schema';
import { goToSignIn } from '../../data/sign-in';
import type { ProbeAnswer } from '../../rerun-all';

export async function probeRerunnable(item: {
  forge: string;
  repo: string;
  number: number;
}): Promise<ProbeAnswer> {
  const query = new URLSearchParams({
    forge: item.forge,
    fullName: item.repo,
    number: String(item.number),
  } satisfies Query<'/api/v1/pull-requests/rerunnable'>);
  try {
    const res = await fetch(
      `/api/v1/pull-requests/rerunnable?${query.toString()}`,
      { headers: { Accept: 'application/json' } },
    );
    if (res.status === 401) {
      goToSignIn();
      return { unknown: true };
    }
    if (res.status === 429) return { rateLimited: true };
    if (!res.ok) return { unknown: true };
    const body =
      (await res.json()) as paths['/api/v1/pull-requests/rerunnable']['get']['responses'][200]['content']['application/json'];
    return body.rerunnable
      ? { rerunnable: true }
      : { rerunnable: false, reason: body.reason ?? '' };
  } catch {
    return { unknown: true };
  }
}
