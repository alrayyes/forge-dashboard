// A second click this soon after arming is the tail of a double-click, not
// a decision. Long enough to cover a double-click interval, short enough
// that nobody confirming on purpose notices it. On its own so a page can
// take the guard without the arming state: see vite.config.ts.
export const CONFIRM_GUARD_MS = 400;
