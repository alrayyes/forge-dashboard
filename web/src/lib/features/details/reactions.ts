// The people behind a thumbs reaction, in the words its pill and its list use.
interface Reaction {
  count: number;
  logins: string[];
}

// "from alice, bob and carol": every name, and "and N more" for the people
// past the first ten.
export function who(r: Reaction): string {
  const names = r.logins;
  const more = r.count - names.length;
  if (names.length === 0) return '';
  if (more > 0) return `from ${names.join(', ')} and ${more} more`;
  if (names.length === 1) return `from ${names[0]}`;
  return `from ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// "3 thumbs up, from alice, bob and carol": the pill's accessible name.
export function pillName(r: Reaction, label: string): string {
  const from = who(r);
  return from ? `${r.count} ${label}, ${from}` : `${r.count} ${label}`;
}
