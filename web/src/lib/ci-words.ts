// What a CI status is called on its pill, and drawn with.

export const CI_LABELS: Record<string, string> = {
  success: 'Passed',
  failure: 'Failed',
  pending: 'Running',
  cancelled: 'Cancelled',
  none: 'No checks',
};

// The CI slot (#1563) holds a state (running) and the outcomes it leads to
// (failed, passed): one pill in one fixed-size slot, a glyph and a word,
// so a run turns into its result without the row moving. The glyphs are
// the pipeline panel's own (#1473). A run held for approval is not
// running, so it gets the pause glyph the pipeline panel uses for it.
export const SEGMENTED_CI = new Set(['pending', 'failure', 'success']);

export const CI_SLOT_GLYPHS: Record<string, string> = {
  pending: 'running',
  failure: 'failure',
  success: 'success',
  cancelled: 'cancelled',
};
