// The "Deployed" line under a row (#8052): the newest finished deployment of
// each environment. The server sends the facts; what to show of them is decided
// here.

import { ago, httpHref, type MainBranch } from './main-branches';

// Environments drawn before the rest fold into a count. A failed one always
// shows, since it is the one a person has to act on.
const SHOWN = 2;

type DeployedEntry = {
  environment: string;
  failed: boolean;
  // The tag that was deployed, else the commit.
  version: string;
  // Whether that is a tag, which gets the tag icon (#8252).
  tagged: boolean;
  iso: string | null;
  age: string | null;
  // What a failed environment still runs, null when nothing earlier is known.
  stillOn: string | null;
  stillOnTagged: boolean;
  // How many commits the default branch holds beyond what the environment runs,
  // in words. Null when it is on the head or the forge couldn't say.
  behind: string | null;
  url: string | null;
};

export type DeployedLine = { entries: DeployedEntry[]; more: number };

export function deployedLine(
  b: MainBranch,
  now: number = Date.now(),
): DeployedLine | null {
  const all = b.deployments ?? [];
  if (all.length === 0) return null;
  const shown = all.filter((d, i) => i < SHOWN || d.state === 'failed');
  return {
    entries: shown.map((d) => ({
      environment: d.environment,
      failed: d.state === 'failed',
      version: d.tag || d.sha,
      tagged: !!d.tag,
      iso: d.at,
      age: d.at ? ago(d.at, now) : null,
      stillOn: d.live ? d.live.tag || d.live.sha : null,
      stillOnTagged: !!d.live?.tag,
      behind: d.behind
        ? `${d.behind} ${d.behind === 1 ? 'commit' : 'commits'} behind`
        : null,
      // Only a failure has a run worth opening (#8257).
      url: d.state === 'failed' && d.url ? httpHref(d.url) : null,
    })),
    more: all.length - shown.length,
  };
}

// A failed deployment as the Needs you card lists it. It clears by itself: the
// server sends the newest finished deployment of each environment, so the next
// success replaces the failure.
export type FailedDeployment = {
  forge: string;
  fullName: string;
  environment: string;
  version: string;
  stillOn: string | null;
  at: string | null;
  url: string | null;
  hideId?: string;
  hidden?: boolean;
  hiddenUntil?: string | null;
};

export function failedDeployments(branches: MainBranch[]): FailedDeployment[] {
  return branches.flatMap((b) =>
    (b.deployments ?? [])
      .filter((d) => d.state === 'failed')
      .map((d) => ({
        forge: b.forge,
        fullName: b.fullName,
        environment: d.environment,
        version: d.tag || d.sha,
        stillOn: d.live ? d.live.tag || d.live.sha : null,
        at: d.at,
        url: d.url ? httpHref(d.url) : null,
        ...(d.hideId && {
          hideId: d.hideId,
          hidden: d.hidden,
          hiddenUntil: d.hiddenUntil,
        }),
      })),
  );
}
