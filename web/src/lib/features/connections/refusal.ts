import type { Unchecked } from '#lib/data/api.js';

// A change the server refused to keep a way to sign in (#8446). Nothing was
// changed, and its own words say why.

const CODES = ['last_way_in', 'ways_in_unreadable'];

export function wayInRefusal(body: unknown): string | null {
  const { code, error } = (body ?? {}) as Unchecked<'Error'>;
  return typeof code === 'string' && CODES.includes(code)
    ? String(error)
    : null;
}
