import type { ServerAutoMerged } from '../../data/wire.js';
import { AUTO_MERGED_SEEN_KEY } from './row-state.js';

type Seen = Pick<Storage, 'getItem' | 'setItem'>;

// Says each auto-merge once. What was said is kept so a reload inside the
// server's listing window doesn't say it again; a storage that is blocked
// only means a reload may repeat a toast.
export function createAutoMergedAnnouncer(
  say: (message: string) => void,
  open: () => Seen = () => localStorage,
): (merged: ServerAutoMerged[]) => void {
  // Reaching localStorage can throw where it is blocked, so it is opened
  // inside each try.
  const seen = new Set<string>(
    (() => {
      try {
        return JSON.parse(
          open().getItem(AUTO_MERGED_SEEN_KEY) ?? '[]',
        ) as string[];
      } catch {
        return [];
      }
    })(),
  );
  return (merged) => {
    let changed = false;
    for (const m of merged) {
      const id = `${m.forge}/${m.fullName}#${m.number}@${m.mergedAt}`;
      if (seen.has(id)) continue;
      seen.add(id);
      changed = true;
      say(m.message);
    }
    if (!changed) return;
    try {
      open().setItem(
        AUTO_MERGED_SEEN_KEY,
        JSON.stringify([...seen].slice(-100)),
      );
    } catch {
      // Storage is a convenience.
    }
  };
}
