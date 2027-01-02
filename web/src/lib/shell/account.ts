import type { Picture } from '../features/connections/index.js';

// Who is signed in, as the header's account button and the More sheet's account
// row word it (#8450).
export interface Identity {
  name: string;
  login: string;
  kind: 'passkey' | 'forge';
  picture?: Picture | null;
}

export const ACCOUNT_HREF = '/account.html';

// The pages the account menu links to (#8491), for marking the open one.
export type AccountPage =
  'account' | 'needs-you' | 'settings' | 'audit-log' | 'help';

// What "Signed in" is followed by.
export const signedInWith = (kind: Identity['kind']): string =>
  kind === 'forge' ? 'with a forge account' : 'with a passkey';

// The first letter of the name, a whole code point.
export const initial = (name: string): string =>
  [...name.trim()][0]?.toUpperCase() ?? '';
