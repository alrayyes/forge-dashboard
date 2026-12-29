// The CI pill glyph each status wears, drawn ahead of the word on the shared
// filter pill. The status vocabulary itself is the pill's (FilterPill.svelte).
import type { CiFilterStatus } from '#lib/FilterPill.svelte';

// The CI pill's glyph state for each status. No pipeline takes the skipped
// slash.
export const GLYPH_STATE: Record<CiFilterStatus, string> = {
  failed: 'failure',
  missed: 'not_started',
  passed: 'success',
  running: 'running',
  queued: 'queued',
  cancelled: 'cancelled',
  awaiting_approval: 'awaiting_approval',
  unknown: 'unknown',
  none: 'skipped',
};
