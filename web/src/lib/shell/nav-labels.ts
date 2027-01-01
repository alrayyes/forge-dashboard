// What assistive tech hears for a nav item with counts (#1315, #1439). The
// pills are aria-hidden, so the link's own name carries every number, and the
// name has to contain the words and numbers on screen (WCAG 2.5.3).

import type { NavCount } from '../nav-counts.svelte';

type Count = NavCount | null;

export type PillKind =
  | 'failed'
  | 'passed'
  | 'cancelled'
  | 'running'
  | 'queued'
  | 'awaiting'
  | 'missed'
  | 'turnedOff'
  | 'unknown'
  | 'none'
  | 'noChecks';

// The counts after the total, in the order the pill draws them (#1563): the
// outcomes (failing, passing, then cancelled, #3958), then the running and
// queued states, then the branches held for approval (#2024), then the branches without a
// pipeline. They split the total (#4656): behind and in conflict are facts
// beside them, drawn as markers and not as numbers. Zero is
// never drawn or spoken (#1439). The pill
// (NavPills.svelte) and both names below build from this one list, so the
// order and the zero rule cannot drift apart (#1944).
export function pillParts(
  count: NonNullable<Count>,
): { kind: PillKind; n: number; words: string }[] {
  return [
    {
      kind: 'failed' as const,
      n: count.failed,
      // The icon turns for these, so the name says it too (#8599).
      words: count.failedRunning
        ? `failing (${count.failedRunning} still running)`
        : 'failing',
    },
    { kind: 'passed' as const, n: count.passed ?? 0, words: 'passing' },
    { kind: 'cancelled' as const, n: count.cancelled ?? 0, words: 'cancelled' },
    { kind: 'running' as const, n: count.running ?? 0, words: 'running' },
    {
      kind: 'queued' as const,
      n: count.queued ?? 0,
      // The ring turns for these, so the name says it too (#9047).
      words: count.queuedStarted
        ? `queued (${count.queuedStarted} part way through)`
        : 'queued',
    },
    {
      kind: 'awaiting' as const,
      n: count.awaitingApproval ?? 0,
      words: 'waiting for approval',
    },
    // The two the Scheduled runs tab adds (#9375), as its rows say them.
    { kind: 'missed' as const, n: count.missed ?? 0, words: 'missed' },
    {
      kind: 'turnedOff' as const,
      n: count.turnedOff ?? 0,
      words: 'turned off',
    },
    { kind: 'unknown' as const, n: count.unknown ?? 0, words: 'unknown' },
    {
      kind: 'none' as const,
      n: count.none ?? 0,
      words: 'without a pipeline',
    },
    {
      kind: 'noChecks' as const,
      n: count.noChecks ?? 0,
      words: 'without checks',
    },
  ].filter((part) => part.n > 0);
}

// Whether the pill draws the neutral total (#3489). It leaves it out only when
// exactly one category is present and that count is the total: "2 running" and
// not "2 2". With two categories, or one that falls short of the total (the
// rest sit in no category), the total says something the counts don't. The
// pill and both names ask here, so what is drawn and what is spoken agree.
export function showTotal(count: NonNullable<Count>): boolean {
  const parts = pillParts(count);
  return !(parts.length === 1 && parts[0].n === count.total);
}

export type MarkerKind = 'secret' | 'conflict' | 'behind';

// The two markers on a pill's corner (#4656): a red conflict glyph and an
// amber up arrow, drawn without numbers. They are facts beside the parts, so
// the drawn numbers still add up to the total. The conflict marker comes
// first, since fixing a conflict by hand is the heavier job. A leaked secret
// (#8044) goes before both: Branches only, and the one that can't wait. The
// words carry the counts, and the name and the tooltip speak them in this
// order too.
// Zero is never listed.
export function pillMarkers(
  count: NonNullable<Count>,
): { kind: MarkerKind; n: number; words: string }[] {
  const secrets = count.leakedSecrets ?? 0;
  return [
    {
      kind: 'secret' as const,
      n: secrets,
      words: secrets === 1 ? 'leaked secret' : 'leaked secrets',
    },
    {
      kind: 'conflict' as const,
      n: count.inConflict ?? 0,
      words: 'in conflict',
    },
    {
      kind: 'behind' as const,
      n: count.behindBase ?? 0,
      words: 'behind the base branch',
    },
  ].filter((marker) => marker.n > 0);
}

function states(count: NonNullable<Count>): string {
  const parts = [...pillParts(count), ...pillMarkers(count)].map(
    (p) => `${p.n} ${p.words}`,
  );
  return parts.length ? `, ${parts.join(', ')}` : '';
}

// The text the pill draws, in the order it draws it: the total (unless
// showTotal leaves it out), then the rest.
function drawn(count: NonNullable<Count>): string {
  const total = showTotal(count) ? [count.total] : [];
  return [...total, ...pillParts(count).map((p) => p.n)].join(' ');
}

// The header icon has only the pills on screen. WCAG 2.5.3 wants the name to
// contain the visible text, so it opens with the numbers as drawn, then says
// them in words: "15 2 10 3, Pull requests, 15 total, 2 failing, 10 passing,
// 3 running". When the total only repeats the one count, it is neither drawn
// nor spoken: "2, Pull requests, 2 running". With no count, or none listed, just the page (#1944).
export function headerLabel(name: string, count: Count): string {
  if (!count || count.total === 0) return name;
  const total = showTotal(count) ? `, ${count.total} total` : '';
  return `${drawn(count)}, ${name}${total}${states(count)}`;
}

// The tab shows the numbers above its word, so the name reads the same way
// round: "15 2 10 3 PRs, 2 failing, 10 passing, 3 running". `short` is the word
// on the tab ("PRs").
export function tabLabel(short: string, count: Count): string {
  if (!count || count.total === 0) return short;
  return `${drawn(count)} ${short}${states(count)}`;
}

// A tab of the Branches page (#9375): its word, then the numbers, drawn with no
// total, then the same counts in words. The name holds what is on screen.
export function viewTabName(name: string, count: Count): string {
  if (!count) return name;
  const numbers = pillParts(count).map((p) => p.n);
  return `${name} ${numbers.join(' ')}${states(count)}`;
}

// The tooltip on a header icon: the name without the drawn numbers, then the
// counts in words, markers included (#4656). The icon's own name says the same
// for assistive tech; this is what a pointer reader sees.
export function headerTitle(name: string, count: Count): string {
  if (!count || count.total === 0) return name;
  const total = showTotal(count) ? `, ${count.total} total` : '';
  return `${name}${total}${states(count)}`;
}
