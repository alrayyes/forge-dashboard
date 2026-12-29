import { oldDate } from '#lib/time.svelte.js';

// How long ago a comment was written, in the words its header uses.
export function relativeTime(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const date = oldDate(iso, now);
  if (date) return date;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
