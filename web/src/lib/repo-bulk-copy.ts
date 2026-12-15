// The words the Repositories section's bulk buttons put in their confirm
// dialog and status line (#6830). Plain values in, plain values out, so the
// section only places them.
import type { BulkControl } from './repositories';

const SKIP_LIST_MAX = 3;
const REASON_MAX = 80;

export const plural = (n: number, word = 'repo') =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

export const shortReason = (reason: string) =>
  Array.from(reason).length > REASON_MAX
    ? `${Array.from(reason)
        .slice(0, REASON_MAX - 1)
        .join('')
        .trimEnd()}…`
    : reason;

const verbOf = (enabled: boolean) => (enabled ? 'on' : 'off');

// What the bulk control is called in each sentence it appears in.
const doneLabel = (control: BulkControl, enabled: boolean) =>
  control === 'autoUpdate'
    ? `Auto-update turned ${verbOf(enabled)}`
    : `Rebase bots ${verbOf(enabled)}`;

const turnPhrase = (control: BulkControl, enabled: boolean) =>
  control === 'autoUpdate'
    ? `turn auto-update ${verbOf(enabled)}`
    : `turn ${verbOf(enabled)} rebase bots`;

export const bulkConfirmText = (
  control: BulkControl,
  enabled: boolean,
  noun: string,
) =>
  `Turn ${verbOf(enabled)} ${control === 'autoUpdate' ? 'auto-update' : 'rebase bots'} for ${noun}?`;

export const bulkProgressText = (
  control: BulkControl,
  enabled: boolean,
  noun: string,
) =>
  `${control === 'autoUpdate' ? `Turning auto-update ${verbOf(enabled)}` : `Turning ${verbOf(enabled)} rebase bots`} for ${noun}…`;

type Outcome = { message: string; kind: '' | 'error' };

// The line a finished bulk run leaves in the status area. `skipped` holds
// "repo (reason)" entries, `reasons` the bare failure texts in the same order.
export function bulkOutcome(run: {
  control: BulkControl;
  enabled: boolean;
  targets: string[];
  skipped: string[];
  reasons: string[];
  noun: (n: number) => string;
}): Outcome {
  const { control, enabled, targets, skipped, reasons, noun } = run;
  const done = doneLabel(control, enabled);
  if (targets.length === 1) {
    return skipped.length > 0
      ? {
          message: `Couldn't ${turnPhrase(control, enabled)} for ${targets[0]}: ${shortReason(reasons[0])}`,
          kind: 'error',
        }
      : { message: `${done} for ${targets[0]}.`, kind: '' };
  }
  if (skipped.length === 0)
    return { message: `${done} for all ${noun(targets.length)}.`, kind: '' };
  const shown = skipped.slice(0, SKIP_LIST_MAX).join(', ');
  const rest = skipped.length - SKIP_LIST_MAX;
  const more = rest > 0 ? ` and ${rest} more` : '';
  const succeeded = targets.length - skipped.length;
  return {
    message: `${done} for ${succeeded} of ${noun(targets.length)}. ${skipped.length} skipped: ${shown}${more}.`,
    kind: 'error',
  };
}
