const DAY = 24 * 60 * 60 * 1000;
// The server's own cap (internal/api/tokens.go).
const LIFETIME = 366 * DAY;

// The reader's calendar date, not UTC's: the pick is read back as local time.
function dateOnly(d: Date): string {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

// The custom expiry date input's own limits. Tomorrow, not today: expiresAt
// must be strictly in the future. The last date is the latest one whose end of
// day the server still accepts.
export function expiryDateRange(now: Date): { min: string; max: string } {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const limit = new Date(now.getTime() + LIFETIME);
  const last = new Date(limit);
  if (endOfDay(dateOnly(last)) > limit) last.setDate(last.getDate() - 1);

  return { min: dateOnly(tomorrow), max: dateOnly(last) };
}

// A picked date means the end of that day where the reader is.
export function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59`);
}
