import {
  healthSentence,
  type StartingHealth,
} from '../../data/forge-starting.js';
import { forgeLabelOf } from '../../data/forges.js';
import {
  isRateLimited,
  isRunningLow,
  type RateLimitBudget,
} from '../../data/rate-limit';
import { remainingBand } from './rate-limit-band';

export type AnnouncedForge = StartingHealth & {
  rateLimits?: readonly RateLimitBudget[];
};

// What the health live region says: each forge's reachability, and whether a
// budget is spent or running low. The counts and times in the visible pill
// change on every poll and are left out, so an unchanged state yields the same
// string.
export function healthAnnouncement(forges: AnnouncedForge[]): string {
  return forges
    .map((f) => {
      const name = forgeLabelOf(f.forge);
      const budgets = f.rateLimits ?? [];
      const limited = budgets.some((b) => isRateLimited(b));
      // A spent budget outranks a low one, so the text changes at low and
      // again at spent, never on the count in between. The band is spoken
      // with it, so a drain from under 5% to under 1% is told as it happens
      // and the count inside a band is not.
      const lows = budgets.filter((b) => isRunningLow(b));
      const band = lows
        .map((l) => remainingBand(l))
        .filter((b): b is string => b !== null)
        .sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10))[0];
      // A forge refused for its limit is already called rate limited.
      if (f.reachable === false && f.errorKind === 'rate_limited')
        return healthSentence(name, f);
      return (
        healthSentence(name, f) +
        (limited
          ? ', rate limited'
          : lows.length > 0
            ? `, rate limit low${band ? `, ${band} left` : ''}`
            : '')
      );
    })
    .join('. ');
}
