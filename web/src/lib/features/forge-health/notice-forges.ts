import { wasRefused } from '../../data/forge-lock';
import { isReconnecting } from '../../data/forge-starting';
import { forgeLabelOf } from '../../data/forges';

// A forge the earlier-data notice names, and how old its oldest rows are.
// `starting` is for a forge whose rows are the last run's, with no one asked
// since: the notice words that as the dashboard starting, or with
// `reconnecting` as the forge being read again.
export type NoticeForge = {
  label: string;
  staleSince?: string;
  starting?: boolean;
  reconnecting?: boolean;
  // Its rate limit refused the last read, so its actions are open.
  refused?: boolean;
};

// What the notice is told about each forge kind it names. A kind can have more
// than one host, and the oldest rows on screen are the ones to be careful with.
export function noticeForges(
  kinds: readonly string[],
  health: readonly {
    forge: string;
    staleSince?: string;
    starting?: boolean;
    startingReason?: string;
    cause?: string;
    reachable?: boolean;
    errorKind?: string;
    rateLimits?: readonly unknown[];
  }[],
): NoticeForge[] {
  return kinds.map((kind) => {
    const hosts = health.filter((f) => f.forge === kind);
    // One refused host leaves the kind's actions open, whatever the others do.
    const refused = hosts.some(wasRefused);
    const reconnecting = hosts.length > 0 && hosts.every(isReconnecting);
    return {
      ...(refused ? { refused } : {}),
      ...(reconnecting ? { reconnecting } : {}),
      label: forgeLabelOf(kind),
      staleSince: hosts
        .flatMap((f) => (f.staleSince ? [f.staleSince] : []))
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0],
      // Only when every host is, so a host that was asked and missed still
      // gets the wording that says so.
      starting:
        hosts.length > 0 &&
        hosts.every((f) => f.starting === true || f.cause === 'starting'),
    };
  });
}
