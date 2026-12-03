// What the error banner is told: the words, and what Retry does. Without
// `onretry` the banner has no Retry button.
export type BannerError = { message: string; onretry?: () => void };
