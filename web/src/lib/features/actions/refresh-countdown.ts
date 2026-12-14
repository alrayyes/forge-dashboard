// How long until the next refresh, for a row that waits on one (#5182).
export function refreshCountdown(nextPollAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.ceil((nextPollAt - now) / 1000));
  // The snapshot is late, not lost: say so instead of "0s".
  return seconds === 0 ? 'Refreshing…' : `Next refresh in ${seconds}s`;
}
