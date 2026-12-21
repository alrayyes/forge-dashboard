// Copying one of the board's addresses for the owner to paste into GitHub
// (#5342). The browser's clipboard first; where it refuses (no secure context,
// a denied permission) the selection copy the pipeline dialog uses. Success is
// claimed only when one of them said yes.
export type CopyOutcome = 'copied' | 'failed';

export type CopyDeps = {
  clipboard?: { writeText(text: string): Promise<void> };
  // A synchronous copy through the page selection; true when it worked.
  select?: (text: string) => boolean;
};

export async function copyText(
  text: string,
  deps: CopyDeps,
): Promise<CopyOutcome> {
  try {
    if (deps.clipboard) {
      await deps.clipboard.writeText(text);
      return 'copied';
    }
  } catch {
    // fall through to the selection
  }
  try {
    if (deps.select?.(text)) return 'copied';
  } catch {
    // nothing else to try
  }
  return 'failed';
}

// What the status line says. The address stays on screen to select.
export function copySaid(outcome: CopyOutcome): string {
  return outcome === 'copied'
    ? 'Copied'
    : "Couldn't copy. Select the address and copy it by hand.";
}
