// The CI pill's accessible name starts with its visible word (WCAG 2.5.3) and
// adds the detail; "Open pipeline" is its description. A button that opens the
// pipeline is therefore found by the word it starts with.
export const PIPELINE = {
  name: /^(Running|Failing|Failed|Passed|Skipped|Queued|Cancelled|Approval|Unknown)\b/i,
} as const;
