// The lasting state of a Close the forge refused (a missing permission, a
// rate limit). The locked button is in the pop-up's footer, so a row whose
// pop-up was closed would show nothing. The status cell prints the same note a
// locked Merge does: words, never colour alone, the reason beside the label so
// it is read without opening anything. It leaves when the lock does (the line
// that explains it is dismissed, or the next snapshot clears a stale lock),
// and is skipped while Close is the row's own action, whose locked button
// already says why. An armed row never draws Close, so it keeps the cue.

import {
  type AllowedAction,
  findAction,
  primaryAction,
} from '#lib/data/allowed-actions.js';

export function rowCloseLock(
  item: { allowedActions?: AllowedAction[] },
  entry: { phase: string; reason?: string } | undefined,
): { reason?: string } | null {
  if (!entry || entry.phase !== 'locked') return null;
  if (
    primaryAction(item)?.action === 'close' &&
    !findAction(item, 'cancel_auto_merge')
  )
    return null;
  return { reason: entry.reason };
}
