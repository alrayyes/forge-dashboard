import type { ReleasesBoard } from '#lib/features/releases/index.js';

export type DashboardProps = {
  view: 'pulls' | 'issues' | 'releases' | 'bots';
  // The Releases page hands its board over, so no other page loads it (#8706).
  releasesBoard?: typeof ReleasesBoard;
};
