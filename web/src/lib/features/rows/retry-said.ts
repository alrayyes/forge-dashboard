/** A row control as far as this needs: only a locked one with a way to try
 * again reads Retry. */
type Said = { kind: string; reason?: string; retry?: unknown } | null;

/** Whether a control drawn earlier in the row is a Retry with this reason. */
export function retrySaidBefore(reason: string, before: Said[]): boolean {
  return before.some(
    (other) =>
      other?.kind === 'locked' && !!other.retry && other.reason === reason,
  );
}
