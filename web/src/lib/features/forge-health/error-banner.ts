// What the error banner is told: the words, and what Retry does. Without
// `onretry` the banner has no Retry button.
// `calm` is for a state that mends itself (the server restarting): a polite
// status in neutral colours instead of an assertive alert.
export type BannerError = {
  message: string;
  onretry?: () => void;
  // The button's word when it is not a retry, such as Reload.
  actionLabel?: string;
  calm?: boolean;
};
