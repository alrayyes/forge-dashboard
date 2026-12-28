// A runner going offline sends no event and has no webhook, so a page asks
// again about every minute while it is visible, and when it becomes visible
// after at least a minute away. Never faster than that. Returns what stops it;
// `left` stops it too, at the next turn, for a page with no other hook.
export function pollWhileVisible(
  read: () => void,
  {
    every = 60_000,
    left = () => false,
  }: { every?: number; left?: () => boolean } = {},
): () => void {
  let readAt = Date.now();
  const stop = () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', again);
  };
  const again = () => {
    if (left()) return stop();
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - readAt < every) return;
    readAt = Date.now();
    read();
  };
  const timer = setInterval(again, every);
  document.addEventListener('visibilitychange', again);
  return stop;
}
