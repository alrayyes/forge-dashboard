// What the Scheduled runs tab says about a forge or a repository it can't read.

import type { Schema } from '#lib/data/api.js';
import { isOutage } from '#lib/data/forge-starting.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import type { Caused, CausedForges } from '#lib/data/live-control.js';
import { isRateLimited } from '#lib/data/rate-limit.js';
import { ago, formatTime } from '#lib/time.svelte.js';
import type { ScheduledRead, ScheduledRow } from './scheduled-runs.js';

export type ForgeTrouble = { forge: string; sentence: string };

function sentenceFor(
  f: Caused,
  rows: ScheduledRow[],
  now: number,
): string | null {
  const spent = (f.rateLimits ?? []).find((b) => isRateLimited(b, now));
  const down = isOutage({
    reachable: f.reachable ?? true,
    starting: f.starting,
    forge: f.forge ?? '',
    errorKind: f.errorKind as Schema<'ForgeHealth'>['errorKind'],
  });
  if (!spent && !down) return null;
  const newest = rows
    .map((r) => r.lastRunReadAt)
    .filter((at) => at !== null)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  const since = newest
    ? `so its rows are the ones last read ${ago(newest, now)}.`
    : 'so its rows may be out of date.';
  const label = forgeLabelOf(f.forge ?? '');
  return spent
    ? `${label}’s request limit is used up, ${since} They update after ${formatTime(spent.resetsAt, undefined, now)}.`
    : `${label} can’t be read right now, ${since}`;
}

/** One sentence for each forge with rows here that can't be read. */
export function forgeTroubles(
  forges: CausedForges,
  rows: ScheduledRow[],
  now: number,
): ForgeTrouble[] {
  return forges.flatMap((f) => {
    const mine = rows.filter((r) => r.forge === f.forge);
    const sentence = mine.length > 0 ? sentenceFor(f, mine, now) : null;
    return sentence ? [{ forge: f.forge ?? '', sentence }] : [];
  });
}

/** Says which repositories have never been listed. */
export function unreadSentences(
  unread: ScheduledRead['unread'],
  spokenFor: Set<string>,
): string[] {
  const never = unread.filter((r) => !r.readAt && !spokenFor.has(r.forge));
  const sentences = [
    { waiting: true, one: 'hasn’t', many: 'haven’t', end: 'been read yet' },
    { waiting: false, one: 'couldn’t', many: 'couldn’t', end: 'be read' },
  ].map(({ waiting, one, many, end }) => {
    const repos = never.filter((r) => (r.reason === 'notReadYet') === waiting);
    if (repos.length === 0) return null;
    return repos.length === 1
      ? `${repos[0].fullName} ${one} ${end}, so its workflows may be missing.`
      : `${repos.length} repositories ${many} ${end}, so their workflows may be missing.`;
  });
  return sentences.filter((s) => s !== null);
}
