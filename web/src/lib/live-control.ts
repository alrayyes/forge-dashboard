import { hasTimestamp } from './first-refresh.js';
import type { ForgeCause } from './forge-starting.js';

// The one live control in a list card header (#3699): status, the time of the
// snapshot on screen, the Live updates switch, and refresh. The time is the
// snapshot's own generatedAt, so a refresh that fails leaves it where it was.

export function updatedText(iso: string | null, nowMs: number): string {
  if (!hasTimestamp(iso)) return '';
  const seconds = Math.max(
    0,
    Math.round((nowMs - Date.parse(iso ?? '')) / 1000),
  );
  if (seconds < 60) return `updated ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `updated ${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  return `updated ${Math.round(hours / 24)}d ago`;
}

// The forges' health as far as this control reads it.
export type CausedForges = readonly { cause?: ForgeCause }[];

// "Live" is only true while updates arrive and no forge shows rows held from an
// earlier read. Paused comes first: it is what the user asked for. Then a page
// nothing reaches, whose forge health is old too. A start-up outranks a slow
// forge.
export function liveStatus(
  paused: boolean,
  forges: CausedForges = [],
  notUpdating = false,
): string {
  if (paused) return 'Paused';
  if (notUpdating) return 'Not updating';
  if (forges.some((f) => f.cause === 'starting')) return 'Starting up';
  if (forges.some((f) => f.cause === 'slow')) return 'Slow to answer';
  return 'Live';
}
