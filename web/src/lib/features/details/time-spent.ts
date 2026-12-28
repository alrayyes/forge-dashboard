// Logged time in hours and minutes, never days: a working day and a calendar
// day differ. The short form is drawn, the spoken one is for a screen reader.
export type TimeSpent = { short: string; spoken: string };

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function timeSpentText(seconds: number | undefined): TimeSpent | null {
  if (!seconds) return null;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return { short: 'Under 1m', spoken: 'Under 1 minute' };
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return {
    short: [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' '),
    spoken: [h && unit(h, 'hour'), m && unit(m, 'minute')]
      .filter(Boolean)
      .join(' '),
  };
}
