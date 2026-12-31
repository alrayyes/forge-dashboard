// What each Insights chart hands to chartMotion (#7423): its bar sizes, as
// percentages of the track, and the numbers beside them. A chart with nothing
// to count hands over nothing, so the empty state isn't the first draw and the
// real numbers still count up when they arrive.

import { repoKey } from '#lib/data/repo-ref.js';
import type { Shown } from './chart-motion.js';
import type { bucketAges, countByCi, rankByRepo } from './insights.js';

const nothing = (): Shown => ({ bars: {}, texts: {} });

export const barSize = (count: number, full: number) =>
  full > 0 ? (count / full) * 100 : 0;

function chart(counts: [string, number][], full: number): Shown {
  if (full === 0) return nothing();
  return {
    bars: Object.fromEntries(
      counts.map(([key, count]) => [key, barSize(count, full)]),
    ),
    texts: Object.fromEntries(
      counts.map(([key, count]) => [key, String(count)]),
    ),
  };
}

export const ciMotionInput = (
  counts: ReturnType<typeof countByCi>,
  total: number,
) => chart(Object.entries(counts), total);

export const ageMotionInput = ({
  counts,
  maxCount,
}: ReturnType<typeof bucketAges>) => chart(Object.entries(counts), maxCount);

export const rankKey = ({ forge, repo }: { forge: string; repo: string }) =>
  repoKey(forge, repo);

export const rankMotionInput = ({
  top,
  maxCount,
}: ReturnType<typeof rankByRepo>) =>
  chart(
    top.map((entry) => [rankKey(entry), entry.count]),
    maxCount,
  );
