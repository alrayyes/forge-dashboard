// A saved pick cut to fit the limits is said once, not left quietly smaller.
import { droppedPicksText, takeDroppedPicks } from './persistence.js';

export function reportDroppedPicks(
  notify: (toast: { title: string; message: string; announce: string }) => void,
) {
  const dropped = takeDroppedPicks();
  if (dropped.length === 0) return;
  const message = droppedPicksText(dropped);
  notify({ title: 'Filters trimmed', message, announce: message });
}
