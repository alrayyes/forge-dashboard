const DAY = 24 * 60 * 60 * 1000;

function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// The custom expiry date input's own limits.
export function expiryDateRange(now: Date): { min: string; max: string } {
  return {
    min: dateOnly(new Date(now.getTime() + DAY)),
    max: dateOnly(new Date(now.getTime() + 366 * DAY)),
  };
}

// A picked date means the end of that day where the reader is.
export function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59`);
}
